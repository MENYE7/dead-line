import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import twilio from 'twilio';

import { config } from './config.js';
import { CHARACTERS, SOLUTIONS, LANGS, langOf } from './case.js';
import { createGame, getGame, bus, timeLeftMs } from './game.js';
import { attachRelay } from './relay.js';
import { createLLM } from './llm.js';
import { createBrowserToken, allowToken } from './browserCall.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const llm = createLLM(config);
const twilioClient =
  config.twilioAccountSid && config.twilioAuthToken ? twilio(config.twilioAccountSid, config.twilioAuthToken) : null;

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// ---------------------------------------------------------------- helpers
const xml = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const sign = (callSid) => crypto.createHmac('sha256', config.wsSecret).update(callSid).digest('hex').slice(0, 32);

function baseUrl(req) {
  if (config.publicUrl) return config.publicUrl;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

// Reject requests that don't come from Twilio (needs TWILIO_AUTH_TOKEN + PUBLIC_URL).
function twilioOnly(req, res, next) {
  if (!config.validateTwilioSignature || !config.twilioAuthToken) return next();
  const url = baseUrl(req) + req.originalUrl;
  const ok = twilio.validateRequest(config.twilioAuthToken, req.headers['x-twilio-signature'] || '', url, req.body || {});
  if (!ok) {
    console.warn('[http] bad Twilio signature for', url);
    return res.status(403).send('Forbidden');
  }
  next();
}

function relayTwiml(req, callSid, character, greeting) {
  const L = langOf(getGame(callSid));
  const wsUrl = `${baseUrl(req).replace(/^http/, 'ws')}/relay?callSid=${encodeURIComponent(callSid)}&sig=${sign(callSid)}`;
  const hints = L.hints;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${xml(baseUrl(req))}/handoff">
    <ConversationRelay url="${xml(wsUrl)}"
      welcomeGreeting="${xml(greeting)}"
      welcomeGreetingInterruptible="any"
      interruptible="any"
      interruptSensitivity="medium"
      ignoreBackchannel="true"
      language="${L.code}"
      ttsProvider="Google"
      voice="${xml(L.voices[character])}"
      hints="${xml(hints)}"
      dtmfDetection="true">
      <Parameter name="character" value="${xml(character)}"/>
      <Parameter name="greeting" value="${xml(greeting)}"/>
    </ConversationRelay>
  </Connect>
</Response>`;
}

const sayAndHangup = (text, code = 'en-US') =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="${code}">${xml(text)}</Say><Hangup/></Response>`;

// ---------------------------------------------------------------- routes
// Twilio phone number → "A call comes in" webhook (POST).
app.post('/voice', twilioOnly, (req, res) => {
  const { CallSid, From } = req.body;
  if (!CallSid) return res.status(400).send('Missing CallSid');
  // Browser calls can pick a language (?lang=fr); phone calls use GAME_LANGUAGE.
  const lang = LANGS[req.body.lang] ? req.body.lang : config.defaultLang;
  const game = createGame(CallSid, From || 'unknown', lang);
  const L = langOf(game);
  const greeting = game.returningCaller
    ? L.returningPrefix + L.firstGreeting.split(/(?<=[.?!]) /).slice(2).join(' ')
    : L.firstGreeting;
  console.log(`[call] ${CallSid} started, lang=${lang}, culprit=${game.culprit}`);
  res.type('text/xml').send(relayTwiml(req, CallSid, 'inspector', greeting));
});

// Called by Twilio when a ConversationRelay session ends.
app.post('/handoff', twilioOnly, (req, res) => {
  const { CallSid, SessionStatus, HandoffData, ErrorCode, ErrorMessage } = req.body;
  const game = getGame(CallSid);
  res.type('text/xml');

  if (SessionStatus === 'failed') {
    console.error(`[call] ${CallSid} relay failed`, ErrorCode, ErrorMessage);
    const L = langOf(game);
    return res.send(sayAndHangup(L.dead, L.code));
  }
  if (SessionStatus !== 'ended' || !game) return res.send('<Response><Hangup/></Response>');

  let data = {};
  try {
    data = JSON.parse(HandoffData || '{}');
  } catch {}

  if (data.action === 'transfer' && CHARACTERS[data.to]) {
    const L = langOf(game);
    const finalCall = data.to === 'inspector' && game.status === 'active' && timeLeftMs(game) <= 0;
    const greeting = data.to === 'inspector' ? (finalCall ? L.finalGreeting : L.returnGreeting) : L.greetings[data.to];
    console.log(`[call] ${CallSid} transfer -> ${data.to}`);
    return res.send(relayTwiml(req, CallSid, data.to, greeting));
  }
  return res.send('<Response><Hangup/></Response>');
});

// Live dashboard (for the demo video and the judges).
function dashboardAuth(req, res, next) {
  if (!config.dashboardToken || req.query.token === config.dashboardToken) return next();
  res.status(401).send('Add ?token=… to the URL');
}
app.get('/', (req, res) => res.redirect('/live'));
app.get('/live', dashboardAuth, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'live.html')));
app.get('/events', dashboardAuth, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const onEvent = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  bus.on('event', onEvent);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    bus.off('event', onEvent);
    clearInterval(ping);
  });
});
// Browser calling (Twilio Voice JS SDK): play from the web page with a microphone.
app.get('/vendor/twilio-voice.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, '..', 'node_modules', '@twilio', 'voice-sdk', 'dist', 'twilio.min.js')),
);
app.get('/token', dashboardAuth, async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!allowToken(ip)) return res.status(429).json({ error: 'Too many calls from here. Try again in an hour.' });
  try {
    res.json(await createBrowserToken(baseUrl(req)));
  } catch (err) {
    console.error('[browser] token error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Checks that Claude answers (key, credit, model). Never shows the key.
app.get('/selftest', dashboardAuth, async (req, res) => {
  try {
    const ms = await llm.ping();
    res.json({ claude: 'ok', model: config.mockLLM ? 'mock' : config.model, ms });
  } catch (err) {
    res.status(500).json({ claude: 'error', model: config.model, status: err?.status, message: err?.error?.error?.message || err.message });
  }
});

app.get('/health', (req, res) => res.json({ ok: true, model: config.mockLLM ? 'mock' : config.model }));

// ---------------------------------------------------------------- end of game SMS
async function onGameOver(game) {
  if (!config.smsEnabled || !twilioClient || !config.twilioNumber || !game.from?.startsWith('+')) return;
  if (game.lang === 'fr') {
    const v = game.status === 'solved' ? 'AFFAIRE RÉSOLUE. Vous tenez votre coupable.' : game.status === 'expired' ? 'TEMPS ÉCOULÉ. Les suspects sont repartis.' : 'MAUVAIS SUSPECT. Le coupable court toujours.';
    const culpritName = CHARACTERS[game.culprit].name;
    try {
      await twilioClient.messages.create({ from: config.twilioNumber, to: game.from, body: `DEAD LINE — Mort au Meridian\n${v}\nLe coupable : ${culpritName}.\nRappelez pour une nouvelle enquête : le coupable change à chaque appel.` });
    } catch (err) {
      console.error('[sms] failed:', err.message);
    }
    return;
  }
  const verdict =
    game.status === 'solved' ? 'CASE CLOSED. You got your killer.' : game.status === 'expired' ? 'TIME RAN OUT. The suspects walked.' : 'WRONG SUSPECT. The killer walked free.';
  const mins = Math.round((Date.now() - game.startedAt) / 60000);
  const body = `DEAD LINE — Death at the Meridian\n${verdict}\n\n${SOLUTIONS[game.culprit]}\n\nTime on the case: ${mins} min. Call again for a new case: the killer changes every time.`;
  try {
    await twilioClient.messages.create({ from: config.twilioNumber, to: game.from, body });
  } catch (err) {
    console.error('[sms] failed:', err.message);
  }
}

// ---------------------------------------------------------------- server + websocket
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const callSid = url.searchParams.get('callSid') || '';
  const sig = url.searchParams.get('sig') || '';
  const valid =
    url.pathname === '/relay' &&
    callSid &&
    sig.length === 32 &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(callSid)));
  if (!valid) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => attachRelay(ws, { llm, expectedCallSid: callSid, onGameOver }));
});

export { app, server, sign };

if (process.env.NODE_ENV !== 'test') {
  server.listen(config.port, () => {
    console.log(`Dead Line listening on :${config.port} (model: ${config.mockLLM ? 'MOCK' : config.model})`);
    if (!config.publicUrl) console.log('Tip: set PUBLIC_URL to your ngrok https address.');
  });
}
