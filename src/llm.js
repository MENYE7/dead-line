import Anthropic from '@anthropic-ai/sdk';

// Streams one Claude turn. Calls onText(delta) as text arrives so Twilio can
// start speaking before the full reply exists. Throws if `signal` aborts.
export function createLLM(config) {
  if (config.mockLLM) return mockLLM;
  if (!config.anthropicKey) throw new Error('ANTHROPIC_API_KEY is missing (or set MOCK_LLM=1 for a fake model).');
  // Short timeout and one retry: on a phone call, a quick in-character
  // "the line crackled" beats a long silence.
  const client = new Anthropic({ apiKey: config.anthropicKey, timeout: 15000, maxRetries: 1 });

  // A phone call needs fast answers: ask the model not to think first.
  // If a model refuses that setting, we stop sending it and keep going.
  let sendThinkingOff = true;

  async function run({ system, messages, tools, onText, signal }) {
    const params = { model: config.model, max_tokens: 400, system, messages: cleanHistory(messages), tools };
    if (sendThinkingOff) params.thinking = { type: 'disabled' };
    const stream = client.messages.stream(params, { signal });
    stream.on('text', onText);
    const msg = await stream.finalMessage();
    // Never keep thinking blocks: they are signed against the exact system
    // prompt, and ours changes every turn (time left), so they'd be rejected.
    return { content: msg.content.filter((b) => b.type === 'text' || b.type === 'tool_use'), stopReason: msg.stop_reason };
  }

  return {
    async stream(args) {
      try {
        return await run(args);
      } catch (err) {
        const text = String(err?.error?.error?.message || err?.message || '');
        if (sendThinkingOff && err?.status === 400 && /thinking/i.test(text) && !/signature/i.test(text) && !args.signal?.aborted) {
          console.warn('[llm] model rejected thinking:disabled, retrying without it');
          sendThinkingOff = false;
          return run(args);
        }
        throw err;
      }
    },
    // Tiny request to check the key, credit and model name.
    async ping() {
      const t0 = Date.now();
      await client.messages.create({ model: config.model, max_tokens: 5, messages: [{ role: 'user', content: 'Say ok.' }] });
      return Date.now() - t0;
    },
  };
}

// Removes thinking blocks from past assistant turns (see above). Also drops
// assistant messages left empty by that, so the history stays valid.
export function cleanHistory(messages) {
  return messages
    .map((m) =>
      m.role === 'assistant' && Array.isArray(m.content)
        ? { ...m, content: m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking') }
        : m,
    )
    .filter((m) => !(m.role === 'assistant' && Array.isArray(m.content) && m.content.length === 0));
}

// ---------------------------------------------------------------------------
// Fake model for tests: deterministic, streams word by word, uses tools.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MOCK_DELAY = Number(process.env.MOCK_DELAY_MS || 15);

function lastUserText(messages) {
  const last = messages.at(-1);
  if (!last || last.role !== 'user') return '';
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
  return blocks.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? `TOOL_RESULT:${b.content}` : '')).join(' ');
}

export const mockLLM = {
  async ping() {
    return 1;
  },
  async stream({ messages, tools, onText, signal }) {
    const said = lastUserText(messages);
    const isInspector = tools.some((t) => t.name === 'accuse');
    let text;
    let tool = null;

    if (said.includes('Solution:')) {
      text = said.includes('CORRECT') ? 'You nailed it, Detective. Goodbye.' : 'Wrong suspect, Detective. Better luck next time.';
      tool = { name: 'end_call', input: {} };
    } else if (said.includes('TOOL_RESULT:')) {
      text = "Here's what my officer found.";
    } else if (/chef/i.test(said) && isInspector && !/accuse|did it/i.test(said)) {
      text = 'Putting you through to the chef.';
      tool = { name: 'transfer_call', input: { to: 'chef' } };
    } else if (/inspector/i.test(said) && !isInspector) {
      text = 'Fine, fine, here is the inspector.';
      tool = { name: 'transfer_call', input: { to: 'inspector' } };
    } else if (/did it/i.test(said) && isInspector) {
      text = 'Final answer, then.';
      tool = { name: 'accuse', input: { suspect: 'chef' } };
    } else if (/search/i.test(said) && isInspector) {
      text = 'Sending an officer.';
      tool = { name: 'search_location', input: { location: 'cellar' } };
    } else {
      text =
        'Well, my friend, I was in the kitchen all night long, every minute, I swear on my mother and on every pan in that kitchen, you can ask anybody you like.';
    }

    for (const word of text.split(' ')) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      onText(word + ' ');
      await sleep(MOCK_DELAY);
    }
    const content = [{ type: 'text', text }];
    if (tool) content.push({ type: 'tool_use', id: `toolu_mock_${Math.random().toString(36).slice(2)}`, ...tool });
    return { content, stopReason: tool ? 'tool_use' : 'end_turn' };
  },
};
