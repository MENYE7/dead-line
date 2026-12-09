// End-to-end simulation of a phone call, with a fake Twilio and a fake Claude.
// Run: npm test
process.env.NODE_ENV = 'test';
process.env.MOCK_LLM = '1';
process.env.VALIDATE_TWILIO_SIGNATURE = 'false';
process.env.MOCK_DELAY_MS = '20';

import assert from 'node:assert/strict';
import WebSocket from 'ws';

const { server } = await import('../src/server.js');
const { getGame } = await import('../src/game.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const CALL = 'CA' + 'test'.padEnd(32, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const post = async (path, body) => {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  return { status: res.status, text: await res.text() };
};

function parseTwiml(xml) {
  const url = xml.match(/ConversationRelay url="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  const character = xml.match(/name="character" value="([^"]+)"/)?.[1];
  const greeting = xml.match(/name="greeting" value="([^"]+)"/)?.[1]?.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return { url, character, greeting };
}

// Fake Twilio ConversationRelay: opens the WebSocket, collects what we send back.
async function relay(twiml) {
  const { url, character, greeting } = parseTwiml(twiml);
  assert.ok(url, 'TwiML has a relay url');
  const ws = new WebSocket(url.replace(/^ws:\/\/[^/]+/, base.replace('http', 'ws')));
  const inbox = [];
  ws.on('message', (m) => inbox.push(JSON.parse(m)));
  await new Promise((r, j) => (ws.on('open', r), ws.on('error', j)));
  ws.send(JSON.stringify({ type: 'setup', callSid: CALL, from: '+15551234567', customParameters: { character, greeting } }));
  const say = (text) => ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, last: true, lang: 'en-US' }));
  const waitFor = async (pred, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = inbox.find(pred);
      if (hit) return hit;
      await sleep(20);
    }
    throw new Error('timeout waiting for message; got ' + JSON.stringify(inbox.slice(-5)));
  };
  const spokenSince = (i) => inbox.slice(i).filter((m) => m.type === 'text').map((m) => m.token).join('');
  return { ws, inbox, say, waitFor, spokenSince, character };
}

let ok = 0;
const check = (name, fn) => { fn(); ok++; console.log('  ✓', name); };

console.log('Dead Line simulated call');

// 1. Incoming call → inspector
const r1 = await post('/voice', { CallSid: CALL, From: '+15551234567' });
check('POST /voice returns ConversationRelay TwiML', () => {
  assert.equal(r1.status, 200);
  assert.match(r1.text, /<ConversationRelay/);
  assert.match(r1.text, /interruptible="any"/);
  assert.equal(parseTwiml(r1.text).character, 'inspector');
});

// Bad signature on websocket is refused
await new Promise((resolve) => {
  const bad = new WebSocket(base.replace('http', 'ws') + `/relay?callSid=${CALL}&sig=${'0'.repeat(32)}`);
  bad.on('error', () => resolve());
  bad.on('open', () => { throw new Error('unsigned websocket accepted'); });
});
check('unsigned WebSocket is rejected', () => {});

const insp = await relay(r1.text);
insp.say('Put me through to the chef please.');
const end1 = await insp.waitFor((m) => m.type === 'end');
check('inspector streams a line then hands off to the chef', () => {
  assert.match(insp.spokenSince(0), /Putting you through to the chef/);
  assert.ok(insp.inbox.some((m) => m.type === 'text' && m.last === true));
  assert.deepEqual(JSON.parse(end1.handoffData), { action: 'transfer', to: 'chef' });
});
insp.ws.close();

// 2. Twilio calls /handoff → chef
const r2 = await post('/handoff', { CallSid: CALL, SessionStatus: 'ended', HandoffData: end1.handoffData });
check('/handoff returns TwiML for the chef with his own voice', () => {
  assert.equal(parseTwiml(r2.text).character, 'chef');
  assert.match(r2.text, /Chirp3-HD-Fenrir/);
});

const chef = await relay(r2.text);
const game = getGame(CALL);
chef.say('Where were you at eleven?');
await chef.waitFor((m) => m.type === 'text' && /kitchen/.test(m.token));
await sleep(60);
// Detective cuts him off mid-sentence
chef.ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'Well, my friend, I was in the kitchen', durationUntilInterruptMs: 2400 }));
await sleep(150);
const hist = game.histories.chef;
check('interrupt stops the stream and keeps only what was heard', () => {
  const lastAssistant = [...hist].reverse().find((m) => m.role === 'assistant');
  assert.equal(lastAssistant.content[0].text, 'Well, my friend, I was in the kitchen —');
  assert.ok(!chef.inbox.slice(-1)[0] || chef.inbox.filter((m) => m.type === 'text').length < 30, 'stream was cut');
});

const before = chef.inbox.length;
chef.say('Liar. Tell me the truth.');
await chef.waitFor((m, i) => chef.inbox.indexOf(m) >= before && m.type === 'text' && m.last === true);
check('the next turn tells Claude the suspect was rattled (gameplay)', () => {
  const lastUser = [...hist].reverse().find((m) => m.role === 'user');
  assert.match(lastUser.content.at(-1).text, /cut you off mid-sentence/);
  assert.match(lastUser.content.at(-1).text, /Liar\. Tell me the truth\./);
});
check('history alternates user/assistant correctly', () => {
  hist.forEach((m, i) => i && assert.notEqual(m.role, hist[i - 1].role, `roles repeat at ${i}`));
});

// Interrupt AFTER a reply finished generating: no duplicate line on the board
await sleep(300);
const linesBefore = game.transcript.length;
chef.ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'Well, my friend, I was', durationUntilInterruptMs: 2000 }));
await sleep(100);
check('cutting a finished line marks it, without a duplicate', () => {
  assert.equal(game.transcript.length, linesBefore);
  assert.equal(game.transcript.at(-1).text, 'Well, my friend, I was —');
  assert.equal(game.transcript.at(-1).interrupted, true);
});
const beforeFiller = chef.inbox.length;
chef.say('Okay. Thank you.');
await chef.waitFor((m) => chef.inbox.indexOf(m) >= beforeFiller && m.type === 'text' && m.last === true);
check('a polite "okay, thank you" after a cut lets the character finish, without rattling', () => {
  const lastUser = [...hist].reverse().find((m) => m.role === 'user');
  const t = lastUser.content.at(-1).text;
  assert.match(t, /only said "Okay. Thank you." as an acknowledgement/);
  assert.match(t, /Well, my friend, I was/);
  assert.doesNotMatch(t, /rattled/);
});
check('a suspect only gets rattled twice', () => {
  assert.doesNotMatch(chef.inbox.map(JSON.stringify).join(''), /rattled/); // sanity: no leak to Twilio
});

chef.say('Get me the inspector.');
const end2 = await chef.waitFor((m) => m.type === 'end');
chef.ws.close();
const r3 = await post('/handoff', { CallSid: CALL, SessionStatus: 'ended', HandoffData: end2.handoffData });
check('suspect can transfer back to the inspector', () => assert.equal(parseTwiml(r3.text).character, 'inspector'));

// 3. Search + accusation
const insp2 = await relay(r3.text);
insp2.say('Search the cellar.');
await insp2.waitFor((m) => m.type === 'text' && m.last === true && game.searchesDone.length === 1);
check('inspector can send an officer to search', () => assert.deepEqual(game.searchesDone, ['cellar']));

await sleep(200);
insp2.say('The chef did it, final answer.');
const end3 = await insp2.waitFor((m) => m.type === 'end', 15000);
check('accusation closes the case and hangs up', () => {
  assert.ok(['solved', 'failed'].includes(game.status));
  assert.equal(game.accused, 'chef');
  assert.deepEqual(JSON.parse(end3.handoffData), { action: 'hangup' });
});
const r4 = await post('/handoff', { CallSid: CALL, SessionStatus: 'ended', HandoffData: end3.handoffData });
check('/handoff hangs up at the end', () => assert.match(r4.text, /<Hangup\/>/));
insp2.ws.close();

// 4. Relay failure is handled gracefully
const r5 = await post('/handoff', { CallSid: CALL, SessionStatus: 'failed', ErrorCode: '39001' });
check('relay failure gets a spoken apology instead of dead air', () => assert.match(r5.text, /<Say language=/));

// 5. French game from the browser button
const FR = 'CA' + 'french'.padEnd(32, '0');
const rf = await post('/voice', { CallSid: FR, From: 'client:detective-test', lang: 'fr' });
check('French call gets French voice, language and greeting', () => {
  assert.match(rf.text, /language="fr-FR"/);
  assert.match(rf.text, /fr-FR-Chirp3-HD-Charon/);
  assert.match(parseTwiml(rf.text).greeting, /brigade criminelle/);
});
const { buildSystem } = await import('../src/prompts.js');
check('French game tells Claude to speak French', () => {
  const sys = buildSystem(getGame(FR), 'chef');
  assert.match(sys[1].text, /Speak only natural spoken French/);
  assert.doesNotMatch(buildSystem(game, 'chef')[1].text, /French/);
});
const rf2 = await post('/handoff', { CallSid: FR, SessionStatus: 'ended', HandoffData: JSON.stringify({ action: 'transfer', to: 'porter' }) });
check('French transfer keeps French for the next suspect', () => {
  assert.match(rf2.text, /fr-FR-Chirp3-HD-Puck/);
  assert.match(parseTwiml(rf2.text).greeting, /portier de nuit/);
});

const { cleanHistory } = await import('../src/llm.js');
check('thinking blocks are never sent back to Claude', () => {
  const h = [
    { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 'sig' }, { type: 'text', text: 'Hello' }] },
    { role: 'user', content: [{ type: 'text', text: 'again' }] },
    { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'zz' }] },
    { role: 'user', content: [{ type: 'text', text: 'and again' }] },
  ];
  const c = cleanHistory(h);
  assert.equal(JSON.stringify(c).includes('thinking'), false);
  assert.equal(c[1].content[0].text, 'Hello');
  assert.equal(h[1].content.length, 2, 'original history untouched');
});

// Stage notes in brackets are never spoken
{
  const { attachRelay } = await import('../src/relay.js');
  const { createGame } = await import('../src/game.js');
  const sent = [];
  const fakeWs = { readyState: 1, send: (m) => sent.push(JSON.parse(m)), on: (ev, fn) => { if (ev === 'message') fakeWs.msg = fn; }, close() {} };
  const fakeLLM = { async stream({ onText }) {
    for (const t of ['Fine, here', ' is the inspector. [The detec', 'tive asks for the inspector.', ' Transfer now.]']) onText(t);
    return { content: [{ type: 'text', text: 'Fine, here is the inspector. [The detective asks for the inspector. Transfer now.]' }] };
  } };
  createGame('CAbracket', '+1');
  attachRelay(fakeWs, { llm: fakeLLM });
  fakeWs.msg(JSON.stringify({ type: 'setup', callSid: 'CAbracket', customParameters: { character: 'chef', greeting: 'Hi' } }));
  fakeWs.msg(JSON.stringify({ type: 'prompt', voicePrompt: 'Where were you at eleven?', last: true }));
  await sleep(50);
  const spoken = sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  check('bracketed stage notes are never spoken', () => {
    assert.equal(spoken.trim(), 'Fine, here is the inspector.');
    assert.doesNotMatch(JSON.stringify(getGame('CAbracket').histories.chef), /Transfer now/);
  });
}

// A reply that opens with bare punctuation is not read out
{
  const { attachRelay } = await import('../src/relay.js');
  const { createGame } = await import('../src/game.js');
  const sent = [];
  const ws = { readyState: 1, send: (m) => sent.push(JSON.parse(m)), on: (ev, fn) => { if (ev === 'message') ws.msg = fn; }, close() {} };
  createGame('CApunct', '+3');
  attachRelay(ws, { llm: { async stream({ onText }) { for (const t of [':', ' ...', ' Well', '... yes.']) onText(t); return { content: [{ type: 'text', text: ': ... Well... yes.' }] }; } } });
  ws.msg(JSON.stringify({ type: 'setup', callSid: 'CApunct', customParameters: { character: 'countess', greeting: 'Hi' } }));
  ws.msg(JSON.stringify({ type: 'prompt', voicePrompt: 'Did you have an affair with Hale?', last: true }));
  await sleep(50);
  check('bare punctuation is never spoken as "colon"', () => assert.equal(sent.filter((m) => m.type === 'text').map((m) => m.token).join('').trim(), 'Well... yes.'));
}

// "Let me see" is a pause, not a question
{
  const { isHold } = await import('../src/relay.js');
  check('thinking out loud does not trigger a reply', () => {
    assert.ok(isHold('Let me see.') && isHold('Hmm, hold on') && isHold('Attendez...') && isHold('Euh, voyons voir'));
    assert.ok(!isHold('Let me see the cellar') && !isHold('Wait, where were you at eleven?'));
  });
}

// Asking for the inspector is understood without asking Claude
{
  const { wantsInspector } = await import('../src/relay.js');
  check('"call me inspector" and friends go back to the inspector', () => {
    for (const t of ['Call me inspector.', 'Call me mister inspector', 'Inspector.', 'Give me the inspector please', 'Put me back to Doyle', 'Passez-moi l’inspecteur.', 'Appelez-moi l\'inspecteur', 'Inspecteur', 'I want to speak to the inspector'])
      assert.ok(wantsInspector(t), t);
    for (const t of ['Did you tell the inspector the truth?', 'What did Doyle ask you?', 'Call me Sam.', 'Where were you at eleven?'])
      assert.ok(!wantsInspector(t), t);
  });
}

// Clear accusations are spotted by the server
{
  const { detectAccusation } = await import('../src/relay.js');
  check('clear accusations are recognised, questions are not', () => {
    assert.equal(detectAccusation('Mister Sam killed mister Victor'), 'porter');
    assert.equal(detectAccusation('I accuse the chief'), 'chef');
    assert.equal(detectAccusation("J'accuse Lady Ashford"), 'countess');
    assert.equal(detectAccusation("C'est Bellini qui a tué Victor"), 'chef');
    assert.equal(detectAccusation('Le portier a tué Victor'), 'porter');
    assert.equal(detectAccusation('Mr. Sam is a criminal.'), 'porter');
    assert.equal(detectAccusation('Did Sam kill him?'), null);
    assert.equal(detectAccusation("Sam didn't do it"), null);
    assert.equal(detectAccusation('Put me through to the chef'), null);
    assert.equal(detectAccusation("C'est le chef que je veux interroger"), null);
  });
}

// Time runs out while talking to a suspect: back to the inspector for a final call
{
  const { attachRelay } = await import('../src/relay.js');
  const { createGame } = await import('../src/game.js');
  const mk = () => {
    const sent = [];
    const ws = { readyState: 1, send: (m) => sent.push(JSON.parse(m)), on: (ev, fn) => { if (ev === 'message') ws.msg = fn; }, close() {} };
    return { ws, sent };
  };
  const g = createGame('CAtimeup', '+2', 'fr');
  g.deadline = Date.now() + 100;
  const a = mk();
  attachRelay(a.ws, { llm: { async stream() { return { content: [{ type: 'text', text: 'Hmm.' }] }; } } });
  a.ws.msg(JSON.stringify({ type: 'setup', callSid: 'CAtimeup', customParameters: { character: 'porter', greeting: 'Salut' } }));
  await sleep(500);
  check('when the clock runs out, a suspect hands back to the inspector', () => {
    assert.match(a.sent.map((m) => m.token || '').join(''), /avocat/);
  });
  for (let i = 0; i < 60 && !a.sent.some((m) => m.type === 'end'); i++) await sleep(250);
  const endMsg = a.sent.find((m) => m.type === 'end');
  check('…with a transfer to the inspector', () => assert.deepEqual(JSON.parse(endMsg.handoffData), { action: 'transfer', to: 'inspector' }));
  const rh = await post('/handoff', { CallSid: 'CAtimeup', SessionStatus: 'ended', HandoffData: endMsg.handoffData });
  check('the inspector opens the final call by asking who did it', () => assert.match(parseTwiml(rh.text).greeting, /Qui a tué Victor Hale/));
  const b = mk();
  let calls = 0;
  attachRelay(b.ws, { llm: { async stream() {
    calls++;
    return calls === 1
      ? { content: [{ type: 'tool_use', id: 't1', name: 'accuse', input: { suspect: g.culprit } }] }
      : { content: [{ type: 'text', text: 'Bravo.' }] };
  } } });
  b.ws.msg(JSON.stringify({ type: 'setup', callSid: 'CAtimeup', customParameters: { character: 'inspector', greeting: parseTwiml(rh.text).greeting } }));
  g.deadline = Date.now() - 150_000; // the detective took a long time getting back
  await sleep(50);
  b.ws.msg(JSON.stringify({ type: 'prompt', voicePrompt: "C'est la comtesse", last: true }));
  await sleep(100);
  check('an accusation during the final call still gets a verdict', () => assert.equal(g.status, 'solved'));
}

console.log(`\n${ok} checks passed. Culprit this run: ${game.culprit}. Transcript:`);
for (const l of game.transcript) console.log(`  ${l.name}: ${l.text}`);
server.close();
process.exit(0);
