import { describe, expect, it } from 'vitest';
import { Session } from '../api/session';
import type { TokenResponse } from '../api/types';
import { openLiveStream, type StreamStatus } from './liveStream';

const BASE = 'https://api.binaydungdung.test';

function tokens(access: string, expiresInMs = 15 * 60_000): TokenResponse {
  return {
    tokenType: 'Bearer',
    accessToken: access,
    accessTokenExpiresAt: new Date(Date.now() + expiresInMs).toISOString(),
    refreshToken: `refresh-${access}`,
    refreshTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  };
}

function streamResponse(chunks: string[], keepOpen = false): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      if (!keepOpen) {
        controller.close();
      }
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function problem(status: number, code: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ status, code, detail: code }), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  });
}

interface Call {
  url: string;
  authorization: string | null;
  lastEventId: string | null;
}

/** A fake API: answers each stream request with the next response, and refresh requests with new tokens. */
function fakeApi(responses: (() => Response)[], refreshes: (() => Response)[] = []) {
  const calls: Call[] = [];
  const refreshCalls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCalls.push(String(init?.body));
      const next = refreshes.shift();
      if (next === undefined) {
        throw new Error('unexpected refresh');
      }
      return next();
    }
    calls.push({ url, authorization: headers.get('Authorization'), lastEventId: headers.get('Last-Event-ID') });
    const next = responses.shift();
    if (next === undefined) {
      // Nothing more to say: hang until aborted, as an idle connection would
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      );
    }
    return next();
  }) as typeof fetch;
  return { fetchFn, calls, refreshCalls };
}

function follow(
  api: ReturnType<typeof fakeApi>,
  session: Session,
  options: { finalEvents?: string[]; silenceTimeoutMs?: number } = {},
) {
  const events: [string, unknown, string][] = [];
  const statuses: StreamStatus[] = [];
  const waits: number[] = [];
  let done!: () => void;
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const stream = openLiveStream({
    session,
    path: '/api/v1/orders/2b9d4c61/updates',
    fetchFn: api.fetchFn,
    finalEvents: options.finalEvents ?? ['end'],
    silenceTimeoutMs: options.silenceTimeoutMs,
    random: () => 0,
    delay: async (ms) => {
      waits.push(ms);
    },
    onEvent: (name, data, id) => events.push([name, data, id]),
    onStatus: (status) => {
      statuses.push(status);
      if (['ended', 'failed', 'closed'].includes(status.state)) {
        done();
      }
    },
  });
  return { events, statuses, waits, finished, stream };
}

describe('openLiveStream', () => {
  it('sends the token, parses JSON events and stops after the final event', async () => {
    const api = fakeApi([
      () =>
        streamResponse([
          'retry:3000\n\n',
          'event:order\nid:1.0\ndata:{"status":"CONFIRMED"}\n\n',
          ':heartbeat\n\n',
          'event:end\nid:6.4\ndata:{"status":"DELIVERED"}\n\n',
        ]),
    ]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(api.calls).toEqual([{ url: `${BASE}/api/v1/orders/2b9d4c61/updates`, authorization: 'Bearer a1', lastEventId: null }]);
    expect(run.events).toEqual([
      ['order', { status: 'CONFIRMED' }, '1.0'],
      ['end', { status: 'DELIVERED' }, '6.4'],
    ]);
    expect(run.statuses.map((s) => s.state)).toEqual(['connecting', 'live', 'ended']);
  });

  it('reconnects with Last-Event-ID after the stream drops, waiting the server retry time', async () => {
    const api = fakeApi([
      () => streamResponse(['retry:2000\n\nevent:order\nid:2.0\ndata:{}\n\n']),
      () => streamResponse(['event:end\nid:6.4\ndata:{}\n\n']),
    ]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(api.calls.map((call) => call.lastEventId)).toEqual([null, '2.0']);
    expect(run.waits).toEqual([2000]);
  });

  it('stops for good when the server answers 204 for an order the client saw finish', async () => {
    const api = fakeApi([() => new Response(null, { status: 204 })]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(run.statuses.at(-1)).toEqual({ state: 'ended', endReason: 'already-finished' });
  });

  it('renews the token when the server says it is expiring, then reconnects with the new one', async () => {
    const api = fakeApi(
      [
        () => streamResponse(['event:reconnect\ndata:{"reason":"ACCESS_TOKEN_EXPIRING"}\n\n']),
        () => streamResponse(['event:end\ndata:{}\n\n']),
      ],
      [() => Response.json(tokens('a2'))],
    );
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(api.calls.map((call) => call.authorization)).toEqual(['Bearer a1', 'Bearer a2']);
    expect(api.refreshCalls).toEqual(['{"refreshToken":"refresh-a1"}']);
    expect(run.events.map(([name]) => name)).toEqual(['end']);
  });

  it('renews the token once after a 401 and fails on a second 401 in a row', async () => {
    const api = fakeApi(
      [() => problem(401, 'HTTP_401'), () => problem(401, 'HTTP_401')],
      [() => Response.json(tokens('a2'))],
    );
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(api.calls.map((call) => call.authorization)).toEqual(['Bearer a1', 'Bearer a2']);
    expect(run.statuses.at(-1)?.state).toBe('failed');
  });

  it('stops when the refresh token is refused, since the session is over', async () => {
    const api = fakeApi([() => problem(401, 'HTTP_401')], [() => problem(401, 'INVALID_REFRESH_TOKEN')]);
    const session = Session.fromTokens(BASE, tokens('a1'), api.fetchFn);
    const run = follow(api, session);

    await run.finished;

    expect(session.isEnded).toBe(true);
    expect(run.statuses.at(-1)?.error?.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('waits for Retry-After on 429 and 503, and gives up on 404', async () => {
    const api = fakeApi([
      () => problem(429, 'TOO_MANY_STREAMS', { 'Retry-After': '5' }),
      () => problem(503, 'LIVE_UPDATES_FULL', { 'Retry-After': '7' }),
      () => problem(404, 'ORDER_NOT_FOUND'),
    ]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    expect(run.waits).toEqual([5000, 7000]);
    expect(run.statuses.filter((s) => s.state === 'waiting').map((s) => s.error?.code)).toEqual([
      'TOO_MANY_STREAMS',
      'LIVE_UPDATES_FULL',
    ]);
    expect(run.statuses.at(-1)?.error?.code).toBe('ORDER_NOT_FOUND');
  });

  it('backs off exponentially while the API cannot be reached', async () => {
    const down = () => {
      throw new TypeError('Failed to fetch');
    };
    const api = fakeApi([down, down, down, () => streamResponse(['event:end\ndata:{}\n\n'])]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));

    await run.finished;

    // With no random part: half of 1, 2 and 4 seconds
    expect(run.waits).toEqual([500, 1000, 2000]);
    expect(run.statuses.find((s) => s.state === 'waiting')?.error?.code).toBe('NETWORK_ERROR');
  });

  it('treats a connection that stays silent past the timeout as dead and reconnects', async () => {
    const api = fakeApi([
      () => streamResponse(['event:order\nid:1.0\ndata:{}\n\n'], true),
      () => streamResponse(['event:end\ndata:{}\n\n']),
    ]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn), { silenceTimeoutMs: 20 });

    await run.finished;

    expect(api.calls.map((call) => call.lastEventId)).toEqual([null, '1.0']);
    expect(run.events.map(([name]) => name)).toEqual(['order', 'end']);
  });

  it('ends with closed when the caller closes it', async () => {
    const api = fakeApi([() => streamResponse(['event:order\ndata:{}\n\n'], true)]);
    const run = follow(api, Session.fromTokens(BASE, tokens('a1'), api.fetchFn));
    await new Promise((resolve) => setTimeout(resolve, 10));

    run.stream.close();
    await run.finished;

    expect(run.statuses.at(-1)).toEqual({ state: 'closed' });
  });
});
