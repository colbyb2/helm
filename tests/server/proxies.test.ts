import { describe, expect, it } from 'vitest';
import { proxyMatcher } from '../../src/server/http/proxies.ts';

describe('proxyMatcher', () => {
  it('matches exact addresses (the default)', () => {
    const trusted = proxyMatcher(['127.0.0.1', '::1']);
    expect(trusted('127.0.0.1')).toBe(true);
    expect(trusted('::1')).toBe(true);
    expect(trusted('127.0.0.2')).toBe(false);
    expect(trusted('unknown')).toBe(false);
  });

  it('matches CIDR ranges, e.g. a Docker network', () => {
    const trusted = proxyMatcher(['172.18.0.0/16', 'fd00::/8']);
    expect(trusted('172.18.0.5')).toBe(true);
    expect(trusted('172.18.255.254')).toBe(true);
    expect(trusted('172.19.0.1')).toBe(false);
    expect(trusted('fd12:3456::1')).toBe(true);
    expect(trusted('2a01:4f8::1')).toBe(false);
    expect(trusted('203.0.113.9')).toBe(false);
  });

  it('rejects malformed entries at startup', () => {
    for (const bad of ['caddy', '172.18.0.0/33', '::/129', '10.0.0.0/x', '1.2.3.4/8/8']) {
      expect(() => proxyMatcher([bad]), bad).toThrow(/HELM_TRUST_PROXY/);
    }
  });
});
