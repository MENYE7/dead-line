// One WebSocket = one ConversationRelay session = one character on the line.
// Twilio does speech-to-text, text-to-speech and barge-in detection; this file
// turns caller speech into streamed Claude replies and turns interruptions
// into gameplay.

import { CHARACTERS, SOLUTIONS, SEARCHES, searchResult, langOf } from './case.js';
import { getGame, logLine, emit, timeLeftMs, formatTimeLeft, markSolved } from './game.js';
import { buildSystem, toolsFor } from './prompts.js';
import { config } from './config.js';

const SILENCE_MS = 15000; // wait this long after the agent stops talking before nudging
const MAX_NUDGES = 2;

// Rough time for Twilio to finish speaking a line before we end the session.
export function speechMs(text = '') {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return Math.min(15000, 500 + words * 380);
}

// Short acknowledgements ("okay", "thank you", "d'accord", "merci"…) that
// are not questions or requests.
const FILLER_WORDS = new Set(
  "ok okay okey oui ouais yes yeah yep yup sure right alright all good great fine d'accord daccord dac merci thank thanks you uh huh uh-huh mm mmm hm hmm mhm ah oh bien très tres bon voilà voila go on continue continuez allez je vois i see got it".split(' '),
);
export function isFiller(text = '') {
  const words = text.toLowerCase().replace(/[.,!?;:…"]/g, ' ').replace(/’/g, "'").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 5 && words.every((w) => FILLER_WORDS.has(w));
}

const HOLD_PHRASES = [
  'let me see', 'let me think', 'let me check', 'hold on', 'hang on', 'wait', 'wait a second', 'wait a minute', 'one moment', 'one second', 'just a moment', 'just a second', 'give me a second', 'give me a moment', 'hmm let me see', 'um let me see',
  'attendez', 'attends', 'un instant', 'un moment', 'une seconde', 'voyons', 'voyons voir', 'laissez-moi réfléchir', 'laisse-moi réfléchir', 'je réfléchis', 'deux secondes', 'minute',
];
export function isHold(text = '') {
  const t = text.toLowerCase().replace(/[.,!?;:…"]/g, ' ').replace(/\b(uh|um|euh|hmm|hm|so|bon|alors|ok|okay)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 0 && HOLD_PHRASES.includes(t);
}

// The detective asks to go back to the inspector (English or French, including
// non-native phrasings like "call me inspector" and the bare word).
export function wantsInspector(text = '') {
  const t = text.toLowerCase().replace(/[.,!?;:…"]/g, ' ').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  const who = "(?:the |mister |mr |monsieur |l'|le )?(?:inspector|inspecteur|doyle|frank doyle|frank)";
  if (new RegExp(`^(?:uh |um |euh |ok |okay |bon )?${who}(?: please| s'il vous plaît)?$`).test(t)) return true;
  return new RegExp(`\\b(?:call|pass|give|get|put|bring|send|transfer|connect)(?: me)?(?: back)?(?: to| through to| with)? ${who}\\b`).test(t)
    || new RegExp(`\\b(?:passez|passe|appelez|appelle|donnez|redonnez|repassez|mettez)(?:-moi| moi)?(?: avec)? ${who}\\b`).test(t)
    || new RegExp(`\\b(?:back to|retour à|je veux parler à|i want to (?:talk|speak) to|let me (?:talk|speak) to) ${who}\\b`).test(t);
}

// A clear accusation ("Bellini killed Victor", "j'accuse Sam") → suspect id.
const SUSPECT_WORDS = {
  chef: /\b(bellini|marco|chef|chief|cook|cuisinier)\b/,
  countess: /\b(ashford|evelyn|lady|countess|comtesse|madame)\b/,
  porter: /\b(sam|reyes|porter|portier|potter)\b/,
};
export function detectAccusation(text = '') {
  const t = text.toLowerCase().replace(/[’]/g, "'");
  const clear = /\b(killed|murdered|poisoned|is the killer|is the murderer|is the culprit|did it|is guilty|i accuse|it was|a tué|a empoisonné|est le coupable|est la coupable|est coupable|est l'assassin|j'accuse|is a criminal|is the criminal|is criminal|est un criminel|est le criminel|est criminel)(?![a-z])/.test(t) || /\bc'est .{1,40} qui\b/.test(t);
  if (!clear || /\?\s*$/.test(t) || /\b(not|didn't|pas|n'a)\b/.test(t)) return null;
  const hits = Object.keys(SUSPECT_WORDS).filter((id) => SUSPECT_WORDS[id].test(t));
  return hits.length === 1 ? hits[0] : null;
}

function pushUser(history, blocks) {
  const last = history.at(-1);
  if (last?.role === 'user') last.content.push(...blocks);
  else history.push({ role: 'user', content: blocks });
}

export function attachRelay(ws, { llm, expectedCallSid, onGameOver }) {
  const s = {
    game: null,
    character: null,
    history: null,
    gen: 0,
    abort: null,
    streaming: false,
    pendingNote: null,
    silenceTimer: null,
    nudges: 0,
    finishing: false,
    closing: false,
    deadlineTimer: null,
  };

  const send = (obj) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  };

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    try {
      handle(msg);
    } catch (err) {
      console.error('[relay] handler error', err);
    }
  });

  ws.on('close', () => {
    s.closing = true;
    cancelStream();
    clearSilence();
    clearTimeout(s.deadlineTimer);
  });

  function handle(msg) {
    switch (msg.type) {
      case 'setup':
        return onSetup(msg);
      case 'prompt':
        if (msg.last === false) return; // only act on complete utterances
        if (!s.game || s.closing) return;
        clearSilence();
        s.nudges = 0;
        if (isHold(msg.voicePrompt || '')) return hold(msg.voicePrompt);
        if (s.character !== 'inspector' && wantsInspector(msg.voicePrompt || '')) return handBack(msg.voicePrompt);
        decideCutNote(msg.voicePrompt || '');
        if (s.character === 'inspector' && s.game.status === 'active') {
          const accused = detectAccusation(msg.voicePrompt || '');
          if (accused) s.pendingNote = `${s.pendingNote ? `${s.pendingNote}\n` : ''}[Stage note: this is a clear accusation of ${CHARACTERS[accused].name}. Call accuse with suspect "${accused}" right now. Do not ask for confirmation and do not comment on it first.]`;
        }
        return respond(msg.voicePrompt || '');
      case 'interrupt':
        return onInterrupt(msg);
      case 'dtmf':
        // Escape hatch: press 0 to get back to the inspector.
        if (msg.digit === '0' && s.character !== 'inspector' && !s.closing) {
          cancelStream();
          return endSession({ action: 'transfer', to: 'inspector' }, '');
        }
        return;
      case 'error':
        console.error('[relay] Twilio error:', msg.description);
        return;
      default:
        return;
    }
  }

  function onSetup(msg) {
    if (expectedCallSid && msg.callSid !== expectedCallSid) {
      console.warn('[relay] callSid mismatch, closing');
      return ws.close();
    }
    const game = getGame(msg.callSid);
    if (!game) {
      send({ type: 'text', token: langOf(null).closed, last: true });
      return endSession({ action: 'hangup' }, langOf(null).closed);
    }
    s.game = game;
    s.character = CHARACTERS[msg.customParameters?.character] ? msg.customParameters.character : 'inspector';
    s.history = game.histories[s.character] ||= [];
    if (s.character !== 'inspector') game.interviewed.add(s.character);

    const greeting = msg.customParameters?.greeting || 'Hello?';
    pushUser(s.history, [{ type: 'text', text: '[The call is put through to you.]' }]);
    s.history.push({ role: 'assistant', content: [{ type: 'text', text: greeting }] });
    emit(game, 'speaker', { character: s.character, name: CHARACTERS[s.character].name });
    logLine(game, s.character, greeting);
    armSilence(greeting);

    // The clock: when it runs out, a suspect hands the detective back to the
    // inspector, and the inspector asks for the accusation (one last minute).
    if (game.status === 'active') {
      if (s.character === 'inspector' && timeLeftMs(game) <= 0) startFinalCall(speechMs(greeting));
      else s.deadlineTimer = setTimeout(onDeadline, timeLeftMs(game) + 250);
    }
  }

  const FINAL_CALL_MS = 90_000;

  function startFinalCall(extraMs = 0) {
    const game = s.game;
    if (!game.finalCallUntil) game.finalCallUntil = Date.now() + extraMs + FINAL_CALL_MS;
    clearTimeout(s.deadlineTimer);
    s.deadlineTimer = setTimeout(onFinalCallOver, Math.max(0, game.finalCallUntil - Date.now()) + 250);
  }

  function onDeadline() {
    const game = s.game;
    if (s.closing || game.status !== 'active') return;
    if (s.character !== 'inspector') {
      cancelStream();
      const line = langOf(game).timeUp;
      send({ type: 'text', token: line, last: true });
      s.history.push({ role: 'assistant', content: [{ type: 'text', text: line }] });
      logLine(game, s.character, line);
      return endSession({ action: 'transfer', to: 'inspector' }, line);
    }
    startFinalCall();
    sayWhenFree('[The clock just ran out. Tell the detective, in one or two short sentences, that time is up and the lawyers are at the door, and ask who killed Victor Hale. This is their last chance.]');
  }

  function onFinalCallOver() {
    if (s.closing || s.game.status !== 'active') return;
    sayWhenFree('[The final minute is over and no one was accused. Tell the detective the suspects walked out with their lawyers, say goodbye, and call end_call.]');
  }

  // Inject a stage note as soon as the character is not mid-reply.
  function sayWhenFree(note, tries = 0) {
    if (s.closing || s.game.status !== 'active') return;
    if (s.streaming && tries < 20) return void setTimeout(() => sayWhenFree(note, tries + 1), 500);
    clearSilence();
    respond(note);
  }

  // "Let me see", "hold on", "attendez"…: the detective is thinking. Stay
  // quiet and let them finish; the silence nudge still applies later.
  function hold(text) {
    s.lastCut = null;
    logLine(s.game, 'detective', text);
    pushUser(s.history, [{ type: 'text', text }]);
    armSilence('');
  }

  // "Call me inspector", "passez-moi l'inspecteur", or just "Inspector": no
  // need to ask Claude, hand the detective straight back with a line in voice.
  function handBack(text) {
    cancelStream();
    s.lastCut = null;
    logLine(s.game, 'detective', text);
    const line = langOf(s.game).handBack?.[s.character] || '';
    if (line) {
      send({ type: 'text', token: line, last: true });
      logLine(s.game, s.character, line);
    }
    return endSession({ action: 'transfer', to: 'inspector' }, line);
  }

  function respond(userText) {
    cancelStream();
    const note = s.pendingNote;
    s.pendingNote = null;
    const isMeta = userText.startsWith('[');
    if (!isMeta) logLine(s.game, 'detective', userText);
    // Stamp every turn with the real clock so nobody repeats a stale "eight minutes".
    const clock = timeLeftMs(s.game) > 0 ? `[Clock: ${formatTimeLeft(s.game)} left.]` : '[Clock: time is up.]';
    pushUser(s.history, [{ type: 'text', text: `${note ? `${note}\n` : ''}${userText}\n${clock}` }]);
    return runTurn();
  }

  async function runTurn() {
    const gen = ++s.gen;
    const ac = new AbortController();
    s.abort = ac;
    s.streaming = true;
    const game = s.game;
    const started = Date.now();
    let firstTokenAt = 0;

    // Never read stage notes aloud: drop anything between [ and ], even when
    // the brackets arrive in different chunks of the stream.
    let inBracket = false;
    let startedSpeaking = false;
    let lastChar = '';
    const speakable = (t) => {
      let out = '';
      for (const ch of t) {
        if (ch === '[') inBracket = true;
        else if (ch === ']') inBracket = false;
        else if (!inBracket) out += ch;
      }
      return out;
    };

    let result;
    try {
      result = await llm.stream({
        system: buildSystem(game, s.character),
        messages: s.history,
        tools: toolsFor(s.character),
        signal: ac.signal,
        onText: (t) => {
          if (gen !== s.gen) return;
          let clean = speakable(t).replace(/[*_#`]/g, '');
          // Never let the voice open with bare punctuation (": ", "...") that
          // the text-to-speech would read out as "deux points".
          if (!startedSpeaking) clean = clean.replace(/^[^\p{L}\p{N}]+/u, '');
          if (!clean) return;
          // Missing space between sentences ("roughly.If you"): add it back.
          if (/[.!?…]$/.test(lastChar) && /^\p{L}/u.test(clean)) clean = ' ' + clean;
          clean = clean.replace(/([a-z][.!?])(?=\p{Lu}\p{Ll})/gu, '$1 ');
          lastChar = clean.slice(-1);
          startedSpeaking = true;
          if (!firstTokenAt) {
            firstTokenAt = Date.now();
            emit(game, 'latency', { ms: firstTokenAt - started });
          }
          send({ type: 'text', token: clean, last: false });
        },
      });
    } catch (err) {
      if (ac.signal.aborted || gen !== s.gen) return; // interrupted: expected
      console.error('[relay] Claude error', err?.message || err);
      emit(game, 'error', { message: `Claude error${err?.status ? ` ${err.status}` : ''}: ${err?.error?.error?.message || err?.message || err}` });
      s.streaming = false;
      // Keep the fiction alive instead of crashing the call.
      const line = langOf(game).crackle;
      send({ type: 'text', token: line, last: true });
      s.history.push({ role: 'assistant', content: [{ type: 'text', text: line }] });
      armSilence(line);
      return;
    }
    if (gen !== s.gen) return;
    s.streaming = false;
    s.abort = null;
    send({ type: 'text', token: '', last: true });

    s.history.push({ role: 'assistant', content: result.content });
    // Keep the history as spoken: no bracketed notes.
    for (const b of result.content) if (b.type === 'text') b.text = b.text.replace(/\[[^\]]*\]?/g, '').replace(/\s{2,}/g, ' ').trim();
    result.content = result.content.filter((b) => b.type !== 'text' || b.text);
    const spoken = result.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join(' ')
      .replace(/([.!?…])(?=\p{Lu})/gu, '$1 ')
      .trim();
    if (spoken) logLine(game, s.character, spoken);

    const toolUses = result.content.filter((b) => b.type === 'tool_use');
    if (!toolUses.length) {
      if (s.finishing) return endSession({ action: 'hangup' }, spoken);
      return armSilence(spoken);
    }

    const results = [];
    let next = 'continue';
    let target = null;
    for (const tu of toolUses) {
      const r = executeTool(tu);
      results.push({ type: 'tool_result', tool_use_id: tu.id, content: r.result });
      if (r.after === 'transfer') {
        next = 'transfer';
        target = r.target;
      } else if (r.after === 'hangup') next = 'hangup';
    }
    pushUser(s.history, results);

    if (next === 'transfer') return endSession({ action: 'transfer', to: target }, spoken);
    if (next === 'hangup') return endSession({ action: 'hangup' }, spoken);
    return runTurn(); // speak the tool result (search findings, verdict)
  }

  function executeTool(tu) {
    const game = s.game;
    const input = tu.input || {};
    emit(game, 'tool', { name: tu.name, input });

    switch (tu.name) {
      case 'transfer_call': {
        const to = input.to;
        if (!CHARACTERS[to] || to === s.character) return { result: `Can't transfer to "${to}".` };
        if (to !== 'inspector' && (timeLeftMs(game) <= 0 || game.status !== 'active')) {
          return { result: 'Transfer refused: the suspects have already been released or the case is closed. Tell the detective.' };
        }
        return { result: `Transferring to ${CHARACTERS[to].name}.`, after: 'transfer', target: to };
      }
      case 'search_location': {
        const loc = input.location;
        if (!SEARCHES[loc]) return { result: 'Unknown location.' };
        if (game.searchesDone.includes(loc)) return { result: `Already searched ${SEARCHES[loc].label}: ${searchResult(loc, game.culprit)}` };
        if (game.searchesDone.length >= config.maxSearches) return { result: 'No officers left: all searches have been used.' };
        game.searchesDone.push(loc);
        const found = searchResult(loc, game.culprit);
        emit(game, 'search', { location: SEARCHES[loc].label, found });
        return { result: `Officer reports from ${SEARCHES[loc].label}: ${found}` };
      }
      case 'accuse': {
        if (game.status !== 'active') return { result: `The case is already closed (${game.status}).` };
        // Grace: 90 s after the clock, or until the inspector's final call ends,
        // so a detective never loses the verdict on a technicality.
        if (Date.now() > Math.max(game.finalCallUntil || 0, game.deadline + 90_000) + 15_000) {
          game.status = 'expired';
          return { result: 'Too late: the suspects were released before the accusation. Tell the detective, without revealing the culprit.' };
        }
        const correct = input.suspect === game.culprit;
        game.status = correct ? 'solved' : 'failed';
        game.accused = input.suspect;
        markSolved(game);
        s.finishing = true;
        emit(game, 'verdict', { accused: input.suspect, culprit: game.culprit, correct, solution: SOLUTIONS[game.culprit] });
        onGameOver?.(game);
        return {
          result: `${correct ? 'CORRECT.' : `WRONG. The detective accused ${CHARACTERS[input.suspect].name}.`} Solution: ${SOLUTIONS[game.culprit]}`,
        };
      }
      case 'end_call':
        if (game.status === 'active' && timeLeftMs(game) <= 0) {
          game.status = 'expired';
          emit(game, 'verdict', { expired: true, culprit: game.culprit, solution: SOLUTIONS[game.culprit] });
          onGameOver?.(game);
        }
        return { result: 'Hanging up.', after: 'hangup' };
      default:
        return { result: 'Unknown tool.' };
    }
  }

  function onInterrupt(msg) {
    if (!s.game) return;
    clearSilence();
    const spokenPart = (msg.utteranceUntilInterrupt || '').trim();
    const wasStreaming = s.streaming;
    cancelStream();

    if (wasStreaming) {
      // Reply was cut before Claude finished: keep only what the caller heard
      // (nothing at all if the voice had not started yet).
      if (spokenPart) s.history.push({ role: 'assistant', content: [{ type: 'text', text: `${spokenPart} —` }] });
    } else {
      // Reply finished generating but the voice was still talking.
      const last = s.history.at(-1);
      if (last?.role === 'assistant' && !last.content.some((b) => b.type === 'tool_use') && spokenPart) {
        last.content = [{ type: 'text', text: `${spokenPart} —` }];
      }
    }
    if (!spokenPart) {
      // Cut before a single word was heard: nothing to show on the board.
    } else if (wasStreaming) {
      // The line was never shown: show the part the caller heard.
      logLine(s.game, s.character, `${spokenPart} —`, { interrupted: true });
    } else {
      // The full line is already on the board: mark it as cut, don't repeat it.
      const prev = [...s.game.transcript].reverse().find((l) => l.speaker === s.character);
      if (prev) Object.assign(prev, { text: `${spokenPart} —`, interrupted: true });
      emit(s.game, 'cut', { speaker: s.character, text: `${spokenPart} —` });
    }

    // Gameplay: cutting a suspect off rattles them. Ignore tiny blips, and
    // only the first two real interruptions per suspect make something slip.
    // Whether this rattles the suspect depends on what the detective says
    // next: a real question does, a polite "okay"/"merci" doesn't.
    s.lastCut = {
      text: spokenPart,
      canRattle: s.character !== 'inspector' && (msg.durationUntilInterruptMs ?? 0) > 1500,
    };
  }

  // After an interruption, look at what the detective actually said.
  function decideCutNote(text) {
    const cut = s.lastCut;
    s.lastCut = null;
    if (!cut) return;
    if (isFiller(text)) {
      // Just an acknowledgement: finish the thought, like a real person would.
      s.pendingNote = `[Stage note: the detective only said "${text.trim()}" as an acknowledgement, not a question. In one short sentence, finish the thought you were saying when you were cut off ("${cut.text}"), then stop.]`;
      return;
    }
    s.rattles = s.rattles || 0;
    if (cut.canRattle && s.rattles < 2) {
      s.rattles += 1;
      s.pendingNote =
        '[Stage note: the detective just cut you off mid-sentence. You are rattled. If you were lying, ONE small concrete detail slips out (a time, a place, an object), then you try to cover it. Do not confess your whole secret because of this alone.]';
      emit(s.game, 'rattled', { character: s.character });
    } else {
      s.pendingNote = '[Stage note: the detective interrupted you. Drop what you were saying and answer them.]';
    }
  }

  function armSilence(spoken) {
    clearSilence();
    if (s.closing || s.nudges >= MAX_NUDGES) return;
    s.silenceTimer = setTimeout(() => {
      if (s.closing || s.streaming) return;
      s.nudges += 1;
      respond('[Silence on the line: the detective has not said anything for several seconds. React in character, briefly.]');
    }, speechMs(spoken) + SILENCE_MS);
  }

  function clearSilence() {
    if (s.silenceTimer) clearTimeout(s.silenceTimer);
    s.silenceTimer = null;
  }

  function cancelStream() {
    s.gen += 1;
    if (s.abort) s.abort.abort();
    s.abort = null;
    s.streaming = false;
  }

  function endSession(data, spoken) {
    s.closing = true;
    clearSilence();
    clearTimeout(s.deadlineTimer);
    setTimeout(() => send({ type: 'end', handoffData: JSON.stringify(data) }), speechMs(spoken));
  }

  return s; // exposed for tests
}
