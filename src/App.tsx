import { useEffect, useState } from 'react';
import { Panel } from './components/Panel';
import { loadConfig, type DemoConfig } from './config';
import { CustomerPanel } from './customer/CustomerPanel';
import { RiderPanel } from './rider/RiderPanel';
import { StorePanel } from './store/StorePanel';

/**
 * Three panels side by side, each logged in as its own account: the customer orders and follows the order, the store
 * picks and packs it, and the rider carries it. Each panel follows its own live stream from the API.
 */
export function App() {
  const [config, setConfig] = useState<DemoConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadConfig().then(setConfig, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) {
    return <p className="error page">Could not start: {error}</p>;
  }
  if (config === null) {
    return <p className="page muted">Loading…</p>;
  }
  return (
    <main>
      <header className="top">
        <h1>Quick Commerce · live delivery</h1>
        <p className="muted">
          API <code>{config.apiBaseUrl}</code>
        </p>
      </header>
      <div className="panels">
        <Panel title="Customer" roleHint="CUSTOMER" apiBaseUrl={config.apiBaseUrl} defaultEmail={config.accounts.customer}>
          {(session) => <CustomerPanel session={session} config={config} />}
        </Panel>
        <Panel
          title="Store"
          roleHint="STORE_OPERATOR"
          apiBaseUrl={config.apiBaseUrl}
          defaultEmail={config.accounts.store}
        >
          {(session) => <StorePanel session={session} />}
        </Panel>
        <Panel title="Rider" roleHint="RIDER" apiBaseUrl={config.apiBaseUrl} defaultEmail={config.accounts.rider}>
          {(session) => <RiderPanel session={session} config={config} />}
        </Panel>
      </div>
    </main>
  );
}
