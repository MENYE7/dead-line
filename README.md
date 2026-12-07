# ☎ DEAD LINE

**A murder mystery you solve over the phone.** Call the number, get briefed by a weary homicide inspector, and get patched through to three suspects, each with their own voice, personality, secrets and lies. Catch a contradiction, cut a liar off mid-sentence, send officers to search, and name the killer before the clock runs out. The killer changes every call.

Built for the Twilio Voice AI Hackathon, Track 2 (Voice-First NPC), with **Twilio ConversationRelay** and **Claude**.

## Why it's different

- **Interruptions are a game mechanic.** Twilio's barge-in detection tells us exactly what the suspect had said when you cut in. We keep only what you heard, and the suspect gets *rattled*: if they were lying, a true detail slips out.
- **Real call transfers between characters.** Every character is its own ConversationRelay session with its own TTS voice. "Put me through to the chef" ends one session and the `<Connect action>` handoff starts the next.
- **Consistent lies.** Each game draws a culprit, and every suspect's secret and witness statement is written so all three possible worlds stay consistent. Innocent suspects lie too (about embarrassing secrets), which makes the deduction real.
- **Never breaks character.** Silence, garbled speech, model errors and session failures are all handled in-world.
- **Live case board** at `/live`: transcript, interruptions, searches, verdict and Claude first-token latency, in real time.

## Architecture

```
Caller ──PSTN──▶ Twilio number ──POST /voice──▶ server ──TwiML <Connect><ConversationRelay>
                     │                                          │
                     │  speech-to-text, TTS, barge-in            ▼
                     └──────── WebSocket /relay (signed) ◀──▶ relay.js ──stream──▶ Claude
                                                               │  tools: transfer_call, search_location, accuse, end_call
                     ◀── {type:"end", handoffData} ────────────┘
Twilio ──POST /handoff──▶ server ──TwiML for the next character (new voice) ─▶ …
```

| File | Role |
|---|---|
| `src/server.js` | Twilio webhooks, TwiML, signed WebSocket upgrade, live dashboard, end-of-game SMS |
| `src/relay.js` | One ConversationRelay session: streaming, interruptions, silence, tools, handoffs |
| `src/prompts.js` | Character system prompts and tools |
| `src/case.js` | The case file: suspects, secrets, witness facts, searches, solutions |
| `src/game.js` | Per-call game state and caller memory |

## Run it

1. `npm install`
2. `cp .env.example .env` and fill it in.
3. `npx ngrok http 8080` and put the https URL in `PUBLIC_URL`.
4. `npm start`
5. In the Twilio Console, set your number's **A call comes in** webhook to `POST https://<PUBLIC_URL>/voice`.
6. Call the number. Open `https://<PUBLIC_URL>/live` to watch.

**No phone? Play from the browser.** `/live` has a "Call the inspector" button (Twilio Voice JS SDK). On first use the server creates a TwiML App pointing at `/voice` and an API key for access tokens, and stores them in `.browser-call.json` (git-ignored). Same game, same agents, just a WebRTC leg instead of PSTN.

`npm test` runs a full simulated call (fake Twilio + fake Claude): transfer, interruption, search, accusation, hang-up.

## License

MIT
