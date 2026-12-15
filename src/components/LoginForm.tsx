import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/problems';
import { Session } from '../api/session';

interface Props {
  apiBaseUrl: string;
  defaultEmail: string;
  /** The role the panel needs, checked by the API on every call; shown so the right account is used. */
  roleHint: string;
  onLogin(session: Session): void;
}

export function LoginForm({ apiBaseUrl, defaultEmail, roleHint, onLogin }: Props) {
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin(await Session.login(apiBaseUrl, email.trim(), password));
    } catch (e) {
      setError(loginError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="login" onSubmit={submit}>
      <p className="muted">Log in with an account that has the {roleHint} role.</p>
      <label>
        Email
        <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? 'Logging in…' : 'Log in'}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function loginError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return String(error);
  }
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'Wrong email or password.';
    case 'TOO_MANY_ATTEMPTS':
      return `Too many tries; wait ${error.retryAfterSeconds ?? 60} seconds.`;
    case 'NETWORK_ERROR':
      return 'The API cannot be reached. Is the backend running, and does CORS_ALLOWED_ORIGINS include this page?';
    default:
      return error.message;
  }
}
