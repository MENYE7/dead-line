import { EventEmitter } from 'node:events';
import { SUSPECT_IDS, CHARACTERS } from './case.js';
import { config } from './config.js';

// In-memory store. Fine for a hackathon demo on a single server instance.
const games = new Map(); // callSid -> game
const callers = new Map(); // phone number -> { calls, solved }
export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function createGame(callSid, from, lang = 'en') {
  const caller = callers.get(from) || { calls: 0, solved: 0 };
  caller.calls += 1;
  callers.set(from, caller);

  const game = {
    callSid,
    from,
    lang,
    returningCaller: caller.calls > 1,
    callerStats: caller,
    culprit: SUSPECT_IDS[Math.floor(Math.random() * SUSPECT_IDS.length)],
    startedAt: Date.now(),
    deadline: Date.now() + config.gameMinutes * 60_000,
    status: 'active', // active | solved | failed | expired
    accused: null,
    searchesDone: [],
    interviewed: new Set(),
    histories: {}, // character -> Claude message history
    transcript: [],
  };
  games.set(callSid, game);
  emit(game, 'game', { status: game.status });
  return game;
}

export function getGame(callSid) {
  return games.get(callSid);
}

export function timeLeftMs(game) {
  return Math.max(0, game.deadline - Date.now());
}

export function formatTimeLeft(game) {
  const ms = timeLeftMs(game);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${m} minute${m === 1 ? '' : 's'} ${s} second${s === 1 ? '' : 's'}`;
}

export function logLine(game, speaker, text, extra = {}) {
  const line = { t: Date.now(), speaker, name: speaker === 'detective' ? 'Detective' : CHARACTERS[speaker]?.name, text, ...extra };
  game.transcript.push(line);
  emit(game, 'line', line);
}

export function emit(game, kind, data) {
  bus.emit('event', { kind, callSid: game.callSid, caller: maskNumber(game.from), ...data });
}

export function markSolved(game) {
  if (game.status === 'solved') game.callerStats.solved += 1;
}

function maskNumber(n = '') {
  return n.length > 4 ? `•••${n.slice(-4)}` : n;
}

// Forget games after 2 hours.
setInterval(() => {
  const cutoff = Date.now() - 2 * 3600_000;
  for (const [sid, g] of games) if (g.startedAt < cutoff) games.delete(sid);
}, 10 * 60_000).unref();
