import { describe, expect, it } from 'vitest';
import shippedConfig from '../public/config.json';
import { parseConfig } from './config';

const shipped: Record<string, unknown> = shippedConfig;

describe('parseConfig', () => {
  it('accepts the config.json that npm run dev serves, pointed at the API on localhost:8000', () => {
    const config = parseConfig(shipped);

    expect(config.apiBaseUrl).toBe('http://localhost:8000');
    expect(config.accounts.customer).toBe('binay.demo@example.com');
  });

  it('drops a trailing slash from the API address', () => {
    expect(parseConfig({ ...shipped, apiBaseUrl: 'https://api.binaydungdung.example/' }).apiBaseUrl).toBe(
      'https://api.binaydungdung.example',
    );
  });

  it('refuses a config it cannot work with', () => {
    expect(() => parseConfig(null)).toThrow('not an object');
    expect(() => parseConfig({ ...shipped, apiBaseUrl: '' })).toThrow('apiBaseUrl');
    expect(() => parseConfig({ ...shipped, apiBaseUrl: 'javascript:alert(1)' })).toThrow('http or https');
    expect(() => parseConfig({ ...shipped, deliveryAddress: { address: 'x', latitude: 91, longitude: 0 } })).toThrow(
      'deliveryAddress',
    );
    expect(() => parseConfig({ ...shipped, map: { tileUrl: 'http://tiles.example/{z}/{x}/{y}.png' } })).toThrow('https');
  });
});
