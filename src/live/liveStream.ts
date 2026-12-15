import { ApiError, toApiError } from '../api/problems';
import type { Session } from '../api/session';
import { SseParser } from './sseParser';

export type StreamState = 'connecting' | 'live' | 'waiting' | 'ended' | 'failed' | 'closed';

export interface StreamStatus {
  state: StreamState;
  /** While waiting: when the next try starts (epoch milliseconds). */
  retryAt?: number;
  /** While waiting or failed: what went wrong. */
  error?: ApiError;
  /** Once ended: why the server ended the stream for good. */
  endReason?: string;
}

export interface LiveStreamOptions {
  session: Session;
  /** The stream's path, such as /api/v1/orders/{id}/updates. */
  path: string;
  /** Every event but the server's own control events (reconnect) and comments. */
  onEvent(name: string, data: unknown, id: string): void;
  onStatus(status: StreamStatus): void;
  /** Events after which the stream is over and must not be reopened, such as "end" on an order's stream. */
  finalEvents?: string[];
  fetchFn?: typeof fetch;
  /** Waits ms milliseconds, or rejects when the signal aborts. Tests replace it. */
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
  /** A connection that sends nothing (not even a heartbeat comment) for this long is treated as dead. */
  silenceTimeoutMs?: number;
}

export interface LiveStream {
  close(): void;
}

/** Starting wait after a failure; doubles up to MAX_BACKOFF_MS, with full jitter. */
const FIRST_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
/** What the server tells clients by default (live-updates.reconnect-delay) until a retry field says otherwise. */
const DEFAULT_RECONNECT_MS = 3_000;
/** Three missed heartbeats at the server's 15 seconds. */
const DEFAULT_SILENCE_TIMEOUT_MS = 45_000;

/**
 * Follows one of the API's live update streams with fetch, because a browser's EventSource cannot send the access
 * token. It does what EventSource does and what the API asks of a client on top:
 *
 * - sends the last event id as Last-Event-ID when it reconnects; the server answers 204 for an order the client has
 *   already seen finish, which ends the stream for good
 * - reconnects after the server's "reconnect" event or a dropped connection, after the server's retry time plus a
 *   random part, so that clients cut off together do not all come back at once
 * - renews the access token on a 401 or when the server says the token is expiring, and stops when the session ends
 * - waits for Retry-After on 429 TOO_MANY_STREAMS and 503 LIVE_UPDATES_FULL or LIVE_UPDATES_NOT_READY, and backs off
 *   exponentially, with jitter, while the API cannot be reached
 * - gives up on 403 and 404, which another try would not change
 * - treats a connection that has been silent for three heartbeats as dead, since a proxy may hold a half-open one
 */
export function openLiveStream(options: LiveStreamOptions): LiveStream {
  const controller = new AbortController();
  void run(options, controller.signal);
  return {
    close() {
      controller.abort();
    },
  };
}

async function run(options: LiveStreamOptions, closed: AbortSignal): Promise<void> {
  const fetchFn = options.fetchFn ?? fetch;
  const delay = options.delay ?? abortableDelay;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const finalEvents = new Set(options.finalEvents ?? []);
  const silenceTimeoutMs = options.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;
  let lastEventId = '';
  let reconnectMs = DEFAULT_RECONNECT_MS;
  let failures = 0;
  let renewToken = false;
  let renewedAfter401 = false;

  const report = (status: StreamStatus) => {
    if (!closed.aborted) {
      options.onStatus(status);
    }
  };
  const wait = async (ms: number, error?: ApiError) => {
    report({ state: 'waiting', retryAt: now() + ms, error });
    await delay(ms, closed);
  };
  const backoff = () => {
    const ceiling = Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * 2 ** Math.min(failures, 10));
    failures++;
    return Math.round(ceiling / 2 + (random() * ceiling) / 2);
  };

  try {
    while (!closed.aborted) {
      report({ state: 'connecting' });
      let token: string;
      try {
        token = renewToken ? await options.session.renewAccessToken() : await options.session.accessToken();
        renewToken = false;
      } catch (error) {
        if (options.session.isEnded) {
          report({ state: 'failed', error: asApiError(error) });
          return;
        }
        await wait(backoff(), asApiError(error));
        continue;
      }

      const connection = new AbortController();
      const abortConnection = () => connection.abort();
      closed.addEventListener('abort', abortConnection);
      let response: Response;
      try {
        const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' };
        if (lastEventId !== '') {
          headers['Last-Event-ID'] = lastEventId;
        }
        response = await fetchFn(`${options.session.apiBaseUrl}${options.path}`, {
          headers,
          cache: 'no-store',
          signal: connection.signal,
        });
      } catch (error) {
        closed.removeEventListener('abort', abortConnection);
        if (closed.aborted) {
          return;
        }
        await wait(backoff(), ApiError.unreachable(error));
        continue;
      }

      if (response.status === 204) {
        closed.removeEventListener('abort', abortConnection);
        report({ state: 'ended', endReason: 'already-finished' });
        return;
      }
      if (!response.ok || response.body === null) {
        closed.removeEventListener('abort', abortConnection);
        const error = response.ok
          ? new ApiError(response.status, 'NO_BODY', 'The stream had no body')
          : await toApiError(response);
        if (error.status === 401) {
          // The server may have ended the token early: one renewal, and a second 401 in a row ends the tries
          if (renewedAfter401) {
            report({ state: 'failed', error });
            return;
          }
          renewToken = true;
          renewedAfter401 = true;
          continue;
        }
        if (error.status === 403 || error.status === 404 || error.status === 400) {
          report({ state: 'failed', error });
          return;
        }
        const wanted = error.retryAfterSeconds === null ? backoff() : error.retryAfterSeconds * 1000 + random() * 1000;
        await wait(Math.round(wanted), error);
        continue;
      }

      // Connected: read until the server ends the stream, the connection drops or goes silent, or the caller closes
      report({ state: 'live' });
      failures = 0;
      renewedAfter401 = false;
      let finished: string | null = null;
      let reconnectReason: string | null = null;
      const parser = new SseParser(
        {
          onEvent: (event) => {
            lastEventId = event.lastEventId;
            if (event.event === 'reconnect') {
              reconnectReason = readReason(event.data);
              return;
            }
            let data: unknown;
            try {
              data = JSON.parse(event.data);
            } catch {
              data = event.data;
            }
            options.onEvent(event.event, data, event.lastEventId);
            if (finalEvents.has(event.event)) {
              finished = event.event;
            }
          },
          onRetry: (ms) => {
            reconnectMs = ms;
          },
        },
        lastEventId,
      );

      let silence: ReturnType<typeof setTimeout> | undefined;
      const resetSilence = () => {
        clearTimeout(silence);
        silence = setTimeout(abortConnection, silenceTimeoutMs);
      };
      const reader = response.body.getReader();
      // Aborting the request ends the read in browsers; cancelling the reader as well makes sure of it everywhere
      const cancelReader = () => void reader.cancel().catch(() => undefined);
      connection.signal.addEventListener('abort', cancelReader);
      try {
        const decoder = new TextDecoder();
        resetSilence();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          resetSilence();
          parser.push(decoder.decode(value, { stream: true }));
          if (finished !== null) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      } catch {
        // Dropped, aborted for silence, or closed by the caller; the checks below tell which
      } finally {
        clearTimeout(silence);
        connection.signal.removeEventListener('abort', cancelReader);
        closed.removeEventListener('abort', abortConnection);
      }

      if (closed.aborted) {
        return;
      }
      if (finished !== null) {
        report({ state: 'ended', endReason: finished });
        return;
      }
      if (reconnectReason === 'ACCESS_TOKEN_EXPIRING') {
        renewToken = true;
      }
      // As EventSource does: the server's retry time, plus up to as much again so reconnects spread out
      await wait(Math.round(reconnectMs + random() * reconnectMs));
    }
  } catch (error) {
    if (!closed.aborted) {
      report({ state: 'failed', error: asApiError(error) });
    }
  } finally {
    if (closed.aborted) {
      options.onStatus({ state: 'closed' });
    }
  }
}

function readReason(data: string): string | null {
  try {
    const parsed = JSON.parse(data) as { reason?: unknown };
    return typeof parsed.reason === 'string' ? parsed.reason : null;
  } catch {
    return null;
  }
}

function asApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : ApiError.unreachable(error);
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
