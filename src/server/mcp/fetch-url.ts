import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { HttpError } from '../http/context.ts';
import { receiveUpload } from '../http/files.ts';

/**
 * Downloads a URL on an agent's behalf (upload_attachment with `url`).
 * Only public HTTPS hosts are allowed: every address a name resolves to is
 * checked at connect time (so DNS tricks and redirects can't reach the
 * VPS's own services or private networks), and the body is size-capped.
 */

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 127], // :: and ::1
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

/** True for addresses on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPublicAddress(mapped[1]!);
  const family = isIP(ip);
  if (family === 0) return false;
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

const refuse = (message: string) => new HttpError(400, 'url_not_allowed', message);

/** DNS lookup that fails if any resolved address is private. */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, '', 4);
    const bad = addresses.find((a) => !isPublicAddress(a.address));
    if (bad || addresses.length === 0)
      return callback(refuse(`${hostname} points at a private address.`), '', 4);
    if (options.all) return (callback as (e: null, a: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 30_000;

function get(url: URL, signal: AbortSignal) {
  if (url.protocol !== 'https:') throw refuse('Only https:// URLs can be fetched.');
  if (url.username || url.password) throw refuse('URLs with credentials aren’t allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw refuse(`${host} is a private address.`);
  return new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = request(url, {
      lookup: safeLookup,
      signal,
      headers: { 'user-agent': 'Helm (attachment fetch)', accept: '*/*' },
    });
    req.on('response', resolve);
    req.on('error', reject);
    req.end();
  });
}

export async function fetchToTemp(
  rawUrl: string,
  dir: string,
  maxBytes: number,
): Promise<{ tempPath: string; size: number; sha256: string; mime?: string; name?: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw refuse('That isn’t a valid URL.');
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; ; hop++) {
      const res = await get(url, signal);
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (hop >= MAX_REDIRECTS) throw refuse('Too many redirects.');
        url = new URL(res.headers.location, url);
        continue;
      }
      if (code !== 200) {
        res.resume();
        throw new HttpError(400, 'fetch_failed', `The server answered ${code} for ${url.href}.`);
      }
      const declared = Number(res.headers['content-length']);
      if (declared > maxBytes) {
        res.destroy();
        throw new HttpError(
          413,
          'too_large',
          `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`,
        );
      }
      const saved = await receiveUpload(
        Readable.toWeb(res) as ReadableStream<Uint8Array>,
        dir,
        maxBytes,
      );
      const disposition = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(
        res.headers['content-disposition'] ?? '',
      );
      return {
        ...saved,
        mime: res.headers['content-type'],
        name: disposition
          ? decodeURIComponent(disposition[1]!)
          : decodeURIComponent(url.pathname.split('/').pop() ?? ''),
      };
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const reason = signal.aborted ? 'it took too long' : (err as Error).message;
    throw new HttpError(400, 'fetch_failed', `Couldn’t download ${url.href}: ${reason}.`);
  }
}
