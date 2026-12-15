import { useEffect, useState, type ReactNode } from 'react';
import type { Session } from '../api/session';
import { LoginForm } from './LoginForm';

interface Props {
  title: string;
  roleHint: string;
  apiBaseUrl: string;
  defaultEmail: string;
  children(session: Session): ReactNode;
}

/**
 * One role's column: its own login and session, so one browser window can be the customer, the store and the rider at
 * once, each with its own access token. When the server ends the session (logged out elsewhere, role taken away), the
 * panel goes back to its login form and says why.
 */
export function Panel({ title, roleHint, apiBaseUrl, defaultEmail, children }: Props) {
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (session === null) {
      return undefined;
    }
    return session.onEnded((reason) => {
      setSession(null);
      setNotice(reason.code === 'LOGGED_OUT' ? null : `Your session ended (${reason.code}); log in again.`);
    });
  }, [session]);

  return (
    <section className="panel" aria-label={title}>
      <header className="panel-header">
        <h2>{title}</h2>
        {session && (
          <button type="button" className="link" onClick={() => void session.logout()}>
            Log out
          </button>
        )}
      </header>
      {notice && !session && <p className="error">{notice}</p>}
      {session ? (
        children(session)
      ) : (
        <LoginForm
          apiBaseUrl={apiBaseUrl}
          defaultEmail={defaultEmail}
          roleHint={roleHint}
          onLogin={(created) => {
            setNotice(null);
            setSession(created);
          }}
        />
      )}
    </section>
  );
}
