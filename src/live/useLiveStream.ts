import { useEffect, useRef, useState } from 'react';
import type { Session } from '../api/session';
import { openLiveStream, type StreamStatus } from './liveStream';

/**
 * Follows a live stream while the component is mounted and path is set; a new path closes the old stream and opens
 * the new one. onEvent may change on every render: the latest one is called.
 */
export function useLiveStream(
  session: Session | null,
  path: string | null,
  onEvent: (name: string, data: unknown, id: string) => void,
  finalEvents: string[] = [],
): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>({ state: 'closed' });
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const finals = finalEvents.join(',');

  useEffect(() => {
    if (session === null || path === null) {
      setStatus({ state: 'closed' });
      return undefined;
    }
    // A closed stream reports its end a moment later, when a new one may be running already: it must not hide that one
    let current = true;
    const stream = openLiveStream({
      session,
      path,
      finalEvents: finals === '' ? [] : finals.split(','),
      onEvent: (name, data, id) => {
        if (current) {
          handler.current(name, data, id);
        }
      },
      onStatus: (next) => {
        if (current) {
          setStatus(next);
        }
      },
    });
    return () => {
      current = false;
      stream.close();
    };
  }, [session, path, finals]);

  return status;
}
