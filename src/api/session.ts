import { ApiError, toApiError } from './problems';
import type { TokenResponse } from './types';

type Fetch = typeof fetch;

/** The browser's fetch, called as a plain function: a fetch kept on an object and called as its method fails. */
const browserFetch: Fetch = (input, init) => fetch(input, init);

/** A token is renewed this long before it expires, so a request never leaves with a token about to run out. */
const RENEW_BEFORE_MS = 30_000;

/**
 * One logged-in account: its tokens live only in this object's memory, never in localStorage, so a script injected
 * into the page cannot read them from storage and a closed tab leaves nothing behind. A refresh token works once and
 * a reused one ends the whole session on the server, so refreshes are single-flight: callers that need a new access
 * token at the same time share one refresh request.
 */
export class Session {
  private tokens: TokenResponse;
  private refreshing: Promise<string> | null = null;
  private ended = false;
  private readonly endedListeners = new Set<(reason: ApiError) => void>();

  private constructor(
    private readonly baseUrl: string,
    tokens: TokenResponse,
    private readonly fetchFn: Fetch,
    private readonly now: () => number,
  ) {
    this.tokens = tokens;
  }

  static async login(
    baseUrl: string,
    email: string,
    password: string,
    fetchFn: Fetch = browserFetch,
    now: () => number = Date.now,
  ): Promise<Session> {
    const tokens = await postJson<TokenResponse>(fetchFn, `${baseUrl}/api/v1/auth/login`, { email, password });
    return new Session(baseUrl, tokens, fetchFn, now);
  }

  /** For tests and for a session handed over from elsewhere. */
  static fromTokens(
    baseUrl: string,
    tokens: TokenResponse,
    fetchFn: Fetch = browserFetch,
    now: () => number = Date.now,
  ): Session {
    return new Session(baseUrl, tokens, fetchFn, now);
  }

  get apiBaseUrl(): string {
    return this.baseUrl;
  }

  /** Called once if the session ends on the server (refresh refused), so the panel can ask to log in again. */
  onEnded(listener: (reason: ApiError) => void): () => void {
    this.endedListeners.add(listener);
    return () => this.endedListeners.delete(listener);
  }

  /** A valid access token, renewed first when it is about to expire. */
  async accessToken(): Promise<string> {
    this.checkNotEnded();
    if (Date.parse(this.tokens.accessTokenExpiresAt) - this.now() > RENEW_BEFORE_MS) {
      return this.tokens.accessToken;
    }
    return this.refresh();
  }

  /**
   * A new access token, whatever the current one's expiry: after a 401, the server may have ended the token early
   * (a role was taken away, the session was logged out elsewhere). The token that got the 401 is passed in, so that
   * callers who got their 401 before a refresh finished do not refresh twice.
   */
  async renewAccessToken(rejected?: string): Promise<string> {
    this.checkNotEnded();
    if (rejected !== undefined && rejected !== this.tokens.accessToken) {
      return this.tokens.accessToken;
    }
    return this.refresh();
  }

  /**
   * fetch with the access token. A 401 is retried once with a renewed token; a second 401, or a refresh that is
   * refused, ends the session.
   */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.accessToken();
    let response = await this.send(path, init, token);
    if (response.status === 401) {
      const renewed = await this.renewAccessToken(token);
      response = await this.send(path, init, renewed);
      if (response.status === 401) {
        const error = await toApiError(response);
        this.end(error);
        throw error;
      }
    }
    return response;
  }

  /** fetch, then the JSON body of a 2xx answer, or an ApiError. A 204 gives undefined. */
  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const response = await this.fetch(path, { ...init, headers });
    if (!response.ok) {
      throw await toApiError(response);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  /** Logs this device out on the server; the session ends here whatever the answer. */
  async logout(): Promise<void> {
    if (this.ended) {
      return;
    }
    try {
      await this.fetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Ending it here is what matters; a session the server still has expires with its refresh token
    } finally {
      this.end(new ApiError(401, 'LOGGED_OUT', 'Logged out'));
    }
  }

  get isEnded(): boolean {
    return this.ended;
  }

  private send(path: string, init: RequestInit, token: string): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return this.fetchFn(`${this.baseUrl}${path}`, { ...init, headers }).catch((cause: unknown) => {
      throw cause instanceof DOMException && cause.name === 'AbortError' ? cause : ApiError.unreachable(cause);
    });
  }

  private refresh(): Promise<string> {
    if (this.refreshing === null) {
      this.refreshing = postJson<TokenResponse>(this.fetchFn, `${this.baseUrl}/api/v1/auth/refresh`, {
        refreshToken: this.tokens.refreshToken,
      })
        .then((tokens) => {
          this.tokens = tokens;
          return tokens.accessToken;
        })
        .catch((error: unknown) => {
          // A refused refresh token means the session is over; a network error may pass, so the session stays
          if (error instanceof ApiError && error.status === 401) {
            this.end(error);
          }
          throw error;
        })
        .finally(() => {
          this.refreshing = null;
        });
    }
    return this.refreshing;
  }

  private end(reason: ApiError): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.endedListeners.forEach((listener) => listener(reason));
    this.endedListeners.clear();
  }

  private checkNotEnded(): void {
    if (this.ended) {
      throw new ApiError(401, 'SESSION_ENDED', 'The session has ended; log in again');
    }
  }
}

async function postJson<T>(fetchFn: Fetch, url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    throw ApiError.unreachable(cause);
  }
  if (!response.ok) {
    throw await toApiError(response);
  }
  return (await response.json()) as T;
}
