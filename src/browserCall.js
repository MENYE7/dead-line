// Lets people play from a web page (microphone) instead of a phone.
// On first use, the server creates the two Twilio resources this needs,
// using your Account SID + Auth Token, and remembers them in .browser-call.json:
//   - a TwiML App whose Voice URL is PUBLIC_URL/voice (same game as the phone line)
//   - an API key used to sign short-lived browser access tokens
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import twilio from 'twilio';
import { config } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE = path.join(__dirname, '..', '.browser-call.json');
const APP_NAME = 'Dead Line (browser calls)';
const KEY_NAME = 'Dead Line browser calls';

let setupPromise = null;

function load() {
  try {
    return JSON.parse(fs.readFileSync(STORE, 'utf8'));
  } catch {
    return {};
  }
}

async function setup(publicUrl) {
  if (!config.twilioAccountSid || !config.twilioAuthToken) {
    throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are required for browser calls.');
  }
  const client = twilio(config.twilioAccountSid, config.twilioAuthToken);
  const saved = load();
  const voiceUrl = `${publicUrl}/voice`;

  // 1. TwiML App pointing at our /voice webhook
  let appSid = saved.appSid;
  let app = null;
  if (appSid) app = await client.applications(appSid).fetch().catch(() => null);
  if (!app) {
    const found = await client.applications.list({ friendlyName: APP_NAME, limit: 1 });
    app = found[0] || (await client.applications.create({ friendlyName: APP_NAME, voiceUrl, voiceMethod: 'POST' }));
  }
  if (app.voiceUrl !== voiceUrl) app = await client.applications(app.sid).update({ voiceUrl, voiceMethod: 'POST' });
  appSid = app.sid;

  // 2. API key for signing access tokens
  let { keySid, keySecret } = saved;
  if (!keySid || !keySecret) {
    const key = await client.newKeys.create({ friendlyName: KEY_NAME });
    keySid = key.sid;
    keySecret = key.secret;
    // Hosts like Render wipe local files on restart, so a new key is made each
    // time. Delete the old ones so they don't pile up in the Twilio account.
    try {
      const old = (await client.keys.list({ limit: 100 })).filter((k) => k.friendlyName === KEY_NAME && k.sid !== keySid);
      for (const k of old) await client.keys(k.sid).remove();
      if (old.length) console.log(`[browser] removed ${old.length} old browser-call key(s)`);
    } catch (err) {
      console.warn('[browser] could not clean old keys:', err.message);
    }
  }

  fs.writeFileSync(STORE, JSON.stringify({ appSid, keySid, keySecret }, null, 2), { mode: 0o600 });
  console.log(`[browser] ready (TwiML App ${appSid})`);
  return { appSid, keySid, keySecret };
}

export function ensureBrowserCalling(publicUrl) {
  if (!setupPromise) {
    setupPromise = setup(publicUrl).catch((err) => {
      setupPromise = null;
      throw err;
    });
  }
  return setupPromise;
}

// Simple per-IP limit so a public demo page can't run up the bill.
const hits = new Map();
export function allowToken(ip, perHour = 15) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (list.length >= perHour) return false;
  list.push(now);
  hits.set(ip, list);
  return true;
}

export async function createBrowserToken(publicUrl) {
  const { appSid, keySid, keySecret } = await ensureBrowserCalling(publicUrl);
  const { AccessToken } = twilio.jwt;
  const identity = `detective-${Math.random().toString(36).slice(2, 10)}`;
  const token = new AccessToken(config.twilioAccountSid, keySid, keySecret, { identity, ttl: 3600 });
  token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: appSid, incomingAllow: false }));
  return { token: token.toJwt(), identity };
}
