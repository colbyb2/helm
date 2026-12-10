import { BlockList, isIP } from 'node:net';

export type ProxyMatcher = (ip: string) => boolean;

/**
 * Builds a matcher from HELM_TRUST_PROXY entries: single addresses
 * ("127.0.0.1", "::1") or CIDR ranges ("172.18.0.0/16", "fd00::/8").
 * Throws on anything else so a typo fails at startup, not silently.
 */
export function proxyMatcher(entries: string[]): ProxyMatcher {
  const list = new BlockList();
  for (const entry of entries) {
    const [addr = '', bits, ...rest] = entry.split('/');
    const family = isIP(addr);
    const prefix = bits === undefined ? undefined : Number(bits);
    const max = family === 6 ? 128 : 32;
    if (
      !family ||
      rest.length ||
      (prefix !== undefined && (!Number.isInteger(prefix) || prefix < 0 || prefix > max))
    ) {
      throw new Error(`HELM_TRUST_PROXY: "${entry}" is not an IP address or CIDR range`);
    }
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, prefix, type);
  }
  return (ip) => {
    const family = isIP(ip);
    return family !== 0 && list.check(ip, family === 6 ? 'ipv6' : 'ipv4');
  };
}
