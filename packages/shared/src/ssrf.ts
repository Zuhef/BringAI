import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { SsrfBlockedError } from './errors';

/**
 * SSRF protection (§7).
 *
 * Provider adapters that accept a user-configured base URL (Ollama, custom
 * endpoints, Azure OpenAI) must validate it before making any outbound request,
 * to prevent attackers from coercing the server into calling internal/metadata
 * addresses. {@link assertPublicUrl} additionally resolves DNS and checks every
 * resolved address, defeating DNS-rebinding to private ranges.
 */

function stripBracketsAndZone(host: string): string {
  let h = host.trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  const pct = h.indexOf('%');
  if (pct !== -1) h = h.slice(0, pct);
  return h;
}

function ipv4ToInt(ip: string): number {
  const octets = ip.split('.');
  if (octets.length !== 4) return -1;
  let n = 0;
  for (const octet of octets) {
    if (!/^\d{1,3}$/.test(octet)) return -1;
    const v = Number(octet);
    if (v < 0 || v > 255) return -1;
    n = ((n << 8) | v) >>> 0;
  }
  return n >>> 0;
}

/** Private/reserved IPv4 CIDR blocks (base, prefix-bits). */
const V4_BLOCKS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC1918
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (incl. 169.254.169.254 metadata)
  ['172.16.0.0', 12], // RFC1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // RFC1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
  ['255.255.255.255', 32], // broadcast
];

function isPrivateIPv4Int(ipInt: number): boolean {
  if (ipInt < 0) return false;
  for (const [base, bits] of V4_BLOCKS) {
    const baseInt = ipv4ToInt(base);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((ipInt & mask) >>> 0 === (baseInt & mask) >>> 0) return true;
  }
  return false;
}

function isPrivateIPv4(ip: string): boolean {
  return isPrivateIPv4Int(ipv4ToInt(ip));
}

function ipv6ToBigInt(ip: string): bigint | null {
  let s = ip.toLowerCase();

  // Embedded IPv4 tail, e.g. ::ffff:192.168.0.1
  const lastColon = s.lastIndexOf(':');
  if (lastColon !== -1 && s.slice(lastColon + 1).includes('.')) {
    const v4 = s.slice(lastColon + 1);
    const v4int = ipv4ToInt(v4);
    if (v4int < 0) return null;
    const hi = (v4int >>> 16) & 0xffff;
    const lo = v4int & 0xffff;
    s = `${s.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }

  const halves = s.split('::');
  if (halves.length > 2) return null;

  const headStr = halves[0] ?? '';
  const tailStr = halves.length === 2 ? (halves[1] ?? '') : '';
  const headParts = headStr === '' ? [] : headStr.split(':');
  const tailParts = tailStr === '' ? [] : tailStr.split(':');

  const provided = headParts.length + tailParts.length;
  let groups: string[];
  if (halves.length === 2) {
    if (provided > 7) return null;
    const missing = 8 - provided;
    groups = [...headParts, ...new Array<string>(missing).fill('0'), ...tailParts];
  } else {
    if (provided !== 8) return null;
    groups = headParts;
  }
  if (groups.length !== 8) return null;

  let result = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    result = (result << 16n) | BigInt(parseInt(g, 16));
  }
  return result;
}

function isPrivateIPv6(ip: string): boolean {
  const v = ipv6ToBigInt(ip);
  if (v === null) return false;
  if (v === 0n || v === 1n) return true; // unspecified ::, loopback ::1
  const firstByte = v >> 120n;
  if (firstByte === 0xffn) return true; // ff00::/8 multicast
  if ((firstByte & 0xfen) === 0xfcn) return true; // fc00::/7 unique-local
  const top16 = v >> 112n;
  if ((top16 & 0xffc0n) === 0xfe80n) return true; // fe80::/10 link-local
  if (v >> 32n === 0xffffn) {
    // IPv4-mapped ::ffff:a.b.c.d
    return isPrivateIPv4Int(Number(v & 0xffffffffn));
  }
  return false;
}

/** True if `ip` is a literal IPv4/IPv6 address in a private or reserved range. */
export function isPrivateIp(ip: string): boolean {
  const cleaned = stripBracketsAndZone(ip);
  const kind = isIP(cleaned);
  if (kind === 4) return isPrivateIPv4(cleaned);
  if (kind === 6) return isPrivateIPv6(cleaned);
  return false;
}

export interface SsrfOptions {
  /** Exact hostnames explicitly allowed (bypasses private-IP checks, for trusted homelab Ollama etc.). */
  allowHosts?: readonly string[];
  /** Allowed URL protocols. Defaults to http/https. */
  allowedProtocols?: readonly string[];
  /** DNS resolver, injectable for tests. Returns resolved IP strings. */
  resolver?: (hostname: string) => Promise<string[]>;
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/**
 * Structural, synchronous URL validation: protocol allow-list, no embedded
 * credentials, and rejection of obviously-internal hostnames and literal
 * private IPs. Does not perform DNS resolution.
 */
export function validateUrlStructure(raw: string, options: SsrfOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfBlockedError('Invalid URL');
  }

  const allowedProtocols = options.allowedProtocols ?? ['http:', 'https:'];
  if (!allowedProtocols.includes(url.protocol)) {
    throw new SsrfBlockedError(`Protocol "${url.protocol}" is not allowed`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new SsrfBlockedError('URL must not contain embedded credentials');
  }

  const host = stripBracketsAndZone(url.hostname).toLowerCase();
  if (options.allowHosts?.includes(host)) return url;

  if (host === '' || host === 'localhost' || host === '0.0.0.0') {
    throw new SsrfBlockedError('Host is not allowed');
  }
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) throw new SsrfBlockedError('Host is not allowed');
  }
  if (isIP(host) !== 0 && isPrivateIp(host)) {
    throw new SsrfBlockedError('Host is a private or reserved IP address');
  }
  return url;
}

async function defaultResolver(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true });
  return records.map((r) => r.address);
}

/**
 * Full async validation: structural checks plus DNS resolution, asserting that
 * every resolved address is public. Call this before any outbound request to a
 * user-configured URL.
 */
export async function assertPublicUrl(raw: string, options: SsrfOptions = {}): Promise<URL> {
  const url = validateUrlStructure(raw, options);
  const host = stripBracketsAndZone(url.hostname).toLowerCase();

  if (options.allowHosts?.includes(host)) return url;
  if (isIP(host) !== 0) return url; // literal IP already validated as public above

  const resolver = options.resolver ?? defaultResolver;
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new SsrfBlockedError('Host could not be resolved');
  }
  if (addresses.length === 0) {
    throw new SsrfBlockedError('Host could not be resolved');
  }
  for (const address of addresses) {
    if (isPrivateIp(address)) {
      throw new SsrfBlockedError('Host resolves to a private or reserved IP address');
    }
  }
  return url;
}
