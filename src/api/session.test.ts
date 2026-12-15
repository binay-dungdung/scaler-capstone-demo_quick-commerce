import { describe, expect, it } from 'vitest';
import { ApiError, retryAfterSeconds } from './problems';
import { Session } from './session';
import type { TokenResponse } from './types';

const BASE = 'https://api.binaydungdung.test';
const NOW = Date.parse('2026-12-13T10:00:00Z');

function tokens(access: string, expiresAt = '2026-12-13T10:15:00Z'): TokenResponse {
  return {
    tokenType: 'Bearer',
    accessToken: access,
    accessTokenExpiresAt: expiresAt,
    refreshToken: `refresh-${access}`,
    refreshTokenExpiresAt: '2027-01-12T10:00:00Z',
  };
}

/** Records requests and answers them from a handler. */
function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const requests: { url: string; method: string; authorization: string | null; body: string | null }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers);
    requests.push({
      url,
      method: init.method ?? 'GET',
      authorization: headers.get('Authorization'),
      body: typeof init.body === 'string' ? init.body : null,
    });
    return handler(url, init);
  }) as typeof fetch;
  return { fetchFn, requests };
}

describe('Session', () => {
  it('logs in with email and password and sends the access token', async () => {
    const api = fakeFetch((url) =>
      url.endsWith('/auth/login') ? Response.json(tokens('a1')) : Response.json({ displayName: 'Binay' }),
    );

    const session = await Session.login(BASE, 'binay@example.com', 'long-enough', api.fetchFn, () => NOW);
    const account = await session.json<{ displayName: string }>('/api/v1/accounts/me');

    expect(account.displayName).toBe('Binay');
    expect(api.requests[0]).toMatchObject({
      url: `${BASE}/api/v1/auth/login`,
      method: 'POST',
      body: '{"email":"binay@example.com","password":"long-enough"}',
    });
    expect(api.requests[1]?.authorization).toBe('Bearer a1');
  });

  it('turns a refused login into an ApiError with the problem code', async () => {
    const api = fakeFetch(() =>
      Response.json({ status: 401, code: 'INVALID_CREDENTIALS', detail: 'Wrong email or password' }, { status: 401 }),
    );

    await expect(Session.login(BASE, 'binay@example.com', 'wrong', api.fetchFn)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Wrong email or password',
    });
  });

  it('renews a token about to expire before using it, once for callers at the same time', async () => {
    let refreshes = 0;
    const api = fakeFetch((url) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes++;
        return Response.json(tokens('a2'));
      }
      return Response.json({});
    });
    const session = Session.fromTokens(BASE, tokens('a1', '2026-12-13T10:00:20Z'), api.fetchFn, () => NOW);

    const [first, second] = await Promise.all([session.accessToken(), session.accessToken()]);

    expect([first, second]).toEqual(['a2', 'a2']);
    expect(refreshes).toBe(1);
    expect(api.requests[0]?.body).toBe('{"refreshToken":"refresh-a1"}');
  });

  it('retries a 401 once with a renewed token', async () => {
    const api = fakeFetch((url, init) => {
      if (url.endsWith('/auth/refresh')) {
        return Response.json(tokens('a2'));
      }
      const authorization = new Headers(init.headers).get('Authorization');
      return authorization === 'Bearer a2' ? Response.json({ ok: true }) : new Response(null, { status: 401 });
    });
    const session = Session.fromTokens(BASE, tokens('a1'), api.fetchFn, () => NOW);

    await expect(session.json('/api/v1/orders')).resolves.toEqual({ ok: true });
    expect(api.requests.map((request) => request.authorization)).toEqual(['Bearer a1', null, 'Bearer a2']);
  });

  it('ends when the refresh token is refused, and tells its listeners once', async () => {
    const api = fakeFetch((url) =>
      url.endsWith('/auth/refresh')
        ? Response.json({ code: 'INVALID_REFRESH_TOKEN' }, { status: 401 })
        : new Response(null, { status: 401 }),
    );
    const session = Session.fromTokens(BASE, tokens('a1'), api.fetchFn, () => NOW);
    const ended: string[] = [];
    session.onEnded((reason) => ended.push(reason.code));

    await expect(session.json('/api/v1/orders')).rejects.toMatchObject({ code: 'INVALID_REFRESH_TOKEN' });
    await expect(session.accessToken()).rejects.toMatchObject({ code: 'SESSION_ENDED' });
    expect(ended).toEqual(['INVALID_REFRESH_TOKEN']);
    expect(session.isEnded).toBe(true);
  });

  it('keeps the session when a refresh fails for want of a network', async () => {
    const api = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const session = Session.fromTokens(BASE, tokens('a1', '2026-12-13T10:00:10Z'), api.fetchFn, () => NOW);

    await expect(session.accessToken()).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
    expect(session.isEnded).toBe(false);
  });

  it('logs out on the server and ends here even if the server cannot be reached', async () => {
    const api = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const session = Session.fromTokens(BASE, tokens('a1'), api.fetchFn, () => NOW);
    const ended: string[] = [];
    session.onEnded((reason) => ended.push(reason.code));

    await session.logout();

    expect(api.requests[0]).toMatchObject({ url: `${BASE}/api/v1/auth/logout`, method: 'POST' });
    expect(ended).toEqual(['LOGGED_OUT']);
  });
});

describe('retryAfterSeconds', () => {
  it('reads seconds or an HTTP date, and nothing else', () => {
    expect(retryAfterSeconds('5')).toBe(5);
    expect(retryAfterSeconds('Sun, 13 Dec 2026 10:00:30 GMT', NOW)).toBe(30);
    expect(retryAfterSeconds(null)).toBeNull();
    expect(retryAfterSeconds('soon')).toBeNull();
  });

  it('is kept on the ApiError of a 503', () => {
    expect(new ApiError(503, 'LIVE_UPDATES_FULL', 'full', 5).retryAfterSeconds).toBe(5);
  });
});
