import 'dotenv/config';
import crypto from 'node:crypto';

const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  // Public HTTPS address of this server, e.g. https://abc123.ngrok-free.app (no trailing slash)
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),

  anthropicKey: env.ANTHROPIC_API_KEY,
  // Haiku = lowest latency. Switch to claude-sonnet-5-5 for richer acting if latency allows.
  model: env.CLAUDE_MODEL || 'claude-haiku-5-5',

  twilioAccountSid: env.TWILIO_ACCOUNT_SID,
  twilioAuthToken: env.TWILIO_AUTH_TOKEN,
  twilioNumber: env.TWILIO_PHONE_NUMBER,
  validateTwilioSignature: env.VALIDATE_TWILIO_SIGNATURE !== 'false',
  smsEnabled: env.SMS_ENABLED === 'true',

  // Language for phone calls: en or fr. Browser calls choose with a button.
  defaultLang: env.GAME_LANGUAGE === 'fr' ? 'fr' : 'en',

  gameMinutes: Number(env.GAME_MINUTES || 10),
  maxSearches: Number(env.MAX_SEARCHES || 2),

  // Signs the WebSocket URL so only calls that came through /voice can open a session.
  wsSecret: env.WS_SECRET || crypto.randomBytes(24).toString('hex'),
  dashboardToken: env.DASHBOARD_TOKEN || '',

  // Use a fake Claude for local tests (no API key needed).
  mockLLM: env.MOCK_LLM === '1',
};
