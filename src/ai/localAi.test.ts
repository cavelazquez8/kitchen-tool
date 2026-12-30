import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askAi,
  checkAi,
  forgetCloudAi,
  normalizeAiAddress,
  readAiAddress,
  saveAiAddress,
} from './localAi';

const address = 'https://my-computer.my-network.ts.net';
const event = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

/** Chunks need not line up with events, or even with characters. */
function stream(text: string, size = 7): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size)
          controller.enqueue(bytes.slice(at, at + size));
        controller.close();
      },
    }),
  );
}
function answer(response: Response | (() => Promise<Response>)) {
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
    typeof response === 'function' ? response() : Promise.resolve(response),
  );
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('the AI address', () => {
  it('accepts a bare Tailscale name and remembers it', () => {
    expect(saveAiAddress(' my-computer.my-network.ts.net/ ')).toBe(address);
    expect(readAiAddress()).toBe(address);
  });
  it('refuses anywhere that is not a private Tailscale computer', () => {
    for (const value of [
      '',
      'http://my-computer.my-network.ts.net',
      'https://example.com',
      'https://my-computer.my-network.ts.net.example.com',
      'https://ts.net',
      'https://me:secret@my-computer.my-network.ts.net',
      'https://my-computer.my-network.ts.net/v1',
    ])
      expect(() => normalizeAiAddress(value), value).toThrow();
    localStorage.setItem('mise.local-ai.address.v1', 'https://example.com');
    expect(readAiAddress()).toBeNull();
  });
  it('erases what the cloud version stored and nothing else', () => {
    localStorage.setItem('mise.gemini.connection.v1', 'old token');
    localStorage.setItem('mise.gemini.models.v2', 'old list');
    localStorage.setItem('kitchen-wrapper.inventory.v1', 'my food');
    forgetCloudAi();
    expect(Object.keys(localStorage)).toEqual(['kitchen-wrapper.inventory.v1']);
  });
});

describe('asking', () => {
  const messages = [{ role: 'user' as const, content: 'Soup?' }];

  it('sends only the conversation, with no system prompt, and streams the answer', async () => {
    const fetcher = answer(
      stream(
        event({ role: 'assistant' }) +
          event({ reasoning_content: 'private thinking' }) +
          event({ content: 'Crème' }) +
          event({ content: ' de carottes 🥕' }) +
          'data: [DONE]\n\n',
        3,
      ),
    );
    const seen: string[] = [];
    await expect(askAi(address, messages, { onText: (text) => seen.push(text) })).resolves.toBe(
      'Crème de carottes 🥕',
    );
    expect(seen).toEqual(['Crème', 'Crème de carottes 🥕']);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(`${address}/chat`);
    const body = JSON.parse(init!.body as string);
    expect(body.messages).toEqual(messages);
    expect(JSON.stringify(body)).not.toContain('system');
  });
  it('never presents a cut-off answer as finished', async () => {
    answer(stream(event({ content: 'Boil the' })));
    await expect(askAi(address, messages)).rejects.toThrow('dropped');
  });
  it('keeps what arrived when the user stops', async () => {
    const stop = new AbortController();
    answer(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(event({ content: 'Boil' })));
          stop.signal.addEventListener('abort', () =>
            controller.error(new DOMException('', 'AbortError')),
          );
        },
      });
      return new Response(body);
    });
    await expect(
      askAi(address, messages, { signal: stop.signal, onText: () => stop.abort() }),
    ).resolves.toBe('Boil');
  });
  it('explains each kind of refusal', async () => {
    for (const [status, error, words] of [
      [403, 'person', 'account'],
      [403, 'site', 'website'],
      [429, 'busy', 'busy'],
      [502, 'ai_unavailable', 'starting'],
      [500, '', 'Try again'],
    ] as const) {
      answer(new Response(JSON.stringify({ error }), { status }));
      await expect(askAi(address, messages)).rejects.toThrow(words);
    }
    answer(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(askAi(address, messages)).rejects.toThrow('Tailscale');
    await expect(checkAi(address)).rejects.toThrow('Tailscale');
  });
  it('reports readiness only when a model is loaded', async () => {
    answer(new Response(JSON.stringify({ ready: true, model: 'qwen4' })));
    await expect(checkAi(address)).resolves.toBe('qwen4');
    answer(new Response(JSON.stringify({ ready: false, model: null })));
    await expect(checkAi(address)).rejects.toThrow('starting');
  });
});
