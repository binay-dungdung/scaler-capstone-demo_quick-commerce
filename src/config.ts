import type { Address } from './api/types';

/**
 * Settings read at startup from /config.json, so one build serves every environment: npm run dev serves
 * public/config.json, and the Docker image writes it from environment variables when the container starts.
 */
export interface DemoConfig {
  /** Where the API is, such as http://localhost:8000; no trailing slash. */
  apiBaseUrl: string;
  /** Where the customer's orders go. */
  deliveryAddress: Address;
  map: { tileUrl: string; attribution: string };
  /** Emails filled in on each panel's login form. */
  accounts: { customer: string; store: string; rider: string };
}

export async function loadConfig(fetchFn: typeof fetch = fetch): Promise<DemoConfig> {
  const response = await fetchFn('/config.json', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`/config.json answered ${response.status}`);
  }
  return parseConfig(await response.json());
}

export function parseConfig(raw: unknown): DemoConfig {
  const config = raw as Partial<DemoConfig> | null;
  if (config === null || typeof config !== 'object') {
    throw new Error('config.json is not an object');
  }
  const apiBaseUrl = String(config.apiBaseUrl ?? '').replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(apiBaseUrl);
  } catch {
    throw new Error(`config.json apiBaseUrl is not a URL: "${apiBaseUrl}"`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('config.json apiBaseUrl must be http or https');
  }
  const address = config.deliveryAddress;
  if (
    address === undefined ||
    typeof address.address !== 'string' ||
    !isCoordinate(address.latitude, 90) ||
    !isCoordinate(address.longitude, 180)
  ) {
    throw new Error('config.json deliveryAddress needs address, latitude and longitude');
  }
  const map = config.map;
  if (map === undefined || typeof map.tileUrl !== 'string' || !map.tileUrl.startsWith('https://')) {
    throw new Error('config.json map.tileUrl must be an https URL template');
  }
  return {
    apiBaseUrl,
    deliveryAddress: address,
    map: { tileUrl: map.tileUrl, attribution: String(map.attribution ?? '') },
    accounts: {
      customer: String(config.accounts?.customer ?? ''),
      store: String(config.accounts?.store ?? ''),
      rider: String(config.accounts?.rider ?? ''),
    },
  };
}

function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}
