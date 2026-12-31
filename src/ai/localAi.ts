/** The connection to the user's own AI computer, through its gate (see gate/mise_gate.py). */

const ADDRESS_KEY = 'mise.local-ai.address.v1';
/** A silent connection is given up on; a slow answer that keeps arriving is not. */
const SILENCE_MS = 90_000;

type AiPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface AiTurn {
  role: 'user' | 'assistant';
  content: string | AiPart[];
}

export class LocalAiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalAiError';
  }
}

const UNREACHABLE =
  'Your AI isn’t answering. Check that its computer is on and that Tailscale is connected on this device. If your browser asks to find devices on your network, allow it.';

/** Only a private Tailscale address, so a typo can never send the kitchen to a stranger. */
export function normalizeAiAddress(value: string): string {
  const text = value.trim();
  let url: URL;
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    throw new LocalAiError('Enter the address, such as my-computer.my-network.ts.net.');
  }
  if (
    url.protocol !== 'https:' ||
    !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new LocalAiError(
      'Use your computer’s Tailscale address, such as my-computer.my-network.ts.net.',
    );
  return url.origin;
}

export function readAiAddress(): string | null {
  try {
    return normalizeAiAddress(localStorage.getItem(ADDRESS_KEY) ?? '');
  } catch {
    return null;
  }
}

export function saveAiAddress(value: string): string {
  const address = normalizeAiAddress(value);
  localStorage.setItem(ADDRESS_KEY, address);
  return address;
}

export function forgetAiAddress(): void {
  localStorage.removeItem(ADDRESS_KEY);
}

/** Earlier versions kept a cloud pairing token and model list in this browser. */
export function forgetCloudAi(): void {
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('mise.gemini.')) localStorage.removeItem(key);
  } catch {
    /* Blocked storage has nothing to forget. */
  }
}

async function refusal(response: Response): Promise<LocalAiError> {
  let code = '';
  try {
    code = String(((await response.json()) as { error?: unknown }).error);
  } catch {
    /* The status alone decides the message. */
  }
  if (code === 'person')
    return new LocalAiError('This Tailscale account isn’t allowed to use your AI.');
  if (code === 'site') return new LocalAiError('Your AI doesn’t accept this website.');
  if (code === 'busy')
    return new LocalAiError('Your AI is busy with other requests. Try again in a moment.');
  if (code === 'too_large')
    return new LocalAiError('That message is too large. Send less at a time.');
  if (code === 'ai_unavailable')
    return new LocalAiError('Your AI computer is on, but the AI itself is still starting.');
  return new LocalAiError('Your AI couldn’t answer. Try again.');
}

/** Resolves to the model's name once it is ready to answer. */
export async function checkAi(address: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${address}/health`, {
      cache: 'no-store',
      // Long enough to read and answer a browser's first local-network prompt.
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new LocalAiError(UNREACHABLE);
  }
  if (!response.ok) throw await refusal(response);
  const health = (await response.json().catch(() => null)) as {
    ready?: unknown;
    model?: unknown;
  } | null;
  if (health?.ready !== true || typeof health.model !== 'string')
    throw new LocalAiError('Your AI computer is on, but the AI itself is still starting.');
  return health.model;
}

/**
 * Stream one answer. `onText` receives everything written so far. Stopping keeps what
 * had arrived; any other failure throws.
 */
export async function askAi(
  address: string,
  messages: readonly AiTurn[],
  {
    signal,
    onText,
    schema,
  }: {
    signal?: AbortSignal;
    onText?: (text: string) => void;
    /** Makes the answer JSON of exactly this shape. */
    schema?: object;
  } = {},
): Promise<string> {
  const silence = new AbortController();
  let timer = setTimeout(() => silence.abort(), SILENCE_MS);
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => silence.abort(), SILENCE_MS);
  };
  let text = '';
  let finished = false;
  try {
    const response = await fetch(`${address}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, silence.signal]) : silence.signal,
      // No system prompt: the model gets the conversation and nothing else. A little
      // thinking measurably improves amounts without a long wait.
      body: JSON.stringify({
        messages,
        stream: true,
        reasoning_effort: 'low',
        ...(schema && {
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'answer', strict: true, schema },
          },
        }),
      }),
    });
    if (!response.ok) throw await refusal(response);
    if (!response.body) throw new LocalAiError(UNREACHABLE);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      heard();
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          finished = true;
          break;
        }
        const event = JSON.parse(data) as {
          choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
          error?: unknown;
        };
        if (event.error) throw new LocalAiError('Your AI couldn’t finish that answer. Try again.');
        const piece = event.choices?.[0]?.delta?.content;
        if (piece) {
          text += piece;
          onText?.(text);
        }
      }
    }
  } catch (error) {
    if (signal?.aborted) return text.trim();
    if (error instanceof LocalAiError) throw error;
    throw new LocalAiError(
      text ? 'The connection dropped before the answer was finished. Try again.' : UNREACHABLE,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!finished)
    throw new LocalAiError('The connection dropped before the answer was finished. Try again.');
  if (!text.trim()) throw new LocalAiError('Your AI sent an empty answer. Try again.');
  return text.trim();
}
