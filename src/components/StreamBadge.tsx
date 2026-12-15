import { useEffect, useState } from 'react';
import type { StreamStatus } from '../live/liveStream';

/** Shows whether a live stream is connected, so the viewer knows the screen is current. */
export function StreamBadge({ status }: { status: StreamStatus }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (status.state !== 'waiting') {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [status.state]);

  switch (status.state) {
    case 'live':
      return <span className="badge live">● Live</span>;
    case 'connecting':
      return <span className="badge">Connecting…</span>;
    case 'waiting': {
      const seconds = Math.max(0, Math.ceil(((status.retryAt ?? now) - now) / 1000));
      const why = status.error ? `${status.error.code}; ` : '';
      return <span className="badge warn" title={status.error?.message}>{`${why}reconnecting in ${seconds}s`}</span>;
    }
    case 'ended':
      return <span className="badge">Finished</span>;
    case 'failed':
      return (
        <span className="badge error" title={status.error?.message}>
          {status.error?.code ?? 'Stopped'}
        </span>
      );
    default:
      return <span className="badge muted">Not following</span>;
  }
}
