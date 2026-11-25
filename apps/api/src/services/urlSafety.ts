import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { normalizeWebsiteUrl } from "@website-audit/shared";
import { AppError } from "../lib/errors.js";

/**
 * Server-side SSRF protection for user-submitted URLs.
 *
 * This is the application-level layer. It runs at submission time and will be
 * re-run by the browser worker for every navigation and redirect (Phase 2),
 * together with a network-level egress restriction on the worker host.
 */

const blocked = new BlockList();
// IPv4 special-purpose ranges (RFC 6890 and friends).
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (includes 169.254.169.254 cloud metadata)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
// IPv6 special-purpose ranges.
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments (incl. Teredo 2001::/32)
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // deprecated site-local
  ["ff00::", 8], // multicast
  ["fd00:ec2::254", 128], // AWS IMDS over IPv6 (also covered by fc00::/7)
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

const BLOCKED_HOST_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "lan",
  "home",
  "corp",
  "home.arpa",
  "arpa",
  "test",
  "invalid",
  "example",
  "onion",
];
const BLOCKED_HOSTS = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

/** Expand an IPv6 address into 8 numeric hextets. */
function ipv6Hextets(addr: string): number[] | null {
  let a = addr.toLowerCase().split("%")[0]!;
  // Embedded dotted IPv4 tail, e.g. ::ffff:1.2.3.4
  const v4Tail = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const parts = v4Tail[1]!.split(".").map(Number);
    a = a.slice(0, -v4Tail[1]!.length) + `${((parts[0]! << 8) | parts[1]!).toString(16)}:${((parts[2]! << 8) | parts[3]!).toString(16)}`;
  }
  const [head, tail] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  const all = [...h, ...Array(fill).fill("0"), ...t];
  if (all.length !== 8) return null;
  const nums = all.map((x) => Number.parseInt(x, 16));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

function v4FromHextets(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** True if the address must never be contacted by the crawler. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family !== 6) return true; // not an IP at all — refuse

  const h = ipv6Hextets(address);
  if (!h) return true;
  // Only global unicast (2000::/3) is acceptable on IPv6.
  if ((h[0]! & 0xe000) !== 0x2000 && !(h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0))) {
    return true;
  }
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d): judge the embedded IPv4.
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) {
    return isBlockedAddress(v4FromHextets(h[6]!, h[7]!));
  }
  // NAT64 (64:ff9b::/96) — embedded IPv4 in the last 32 bits.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
    return isBlockedAddress(v4FromHextets(h[6]!, h[7]!));
  }
  // 6to4 (2002::/16) — embedded IPv4 in bits 16..47.
  if (h[0] === 0x2002) {
    return isBlockedAddress(v4FromHextets(h[1]!, h[2]!));
  }
  return blocked.check(address, "ipv6");
}

export function isBlockedHostname(hostname: string, extraBlocked: readonly string[] = []): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (BLOCKED_HOSTS.has(host)) return true;
  const matchesSuffix = (s: string) => host === s || host.endsWith(`.${s}`);
  return BLOCKED_HOST_SUFFIXES.some(matchesSuffix) || extraBlocked.some(matchesSuffix);
}

export type Resolver = (hostname: string) => Promise<string[]>;

export const systemResolver: Resolver = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
};

/**
 * DNS-over-HTTPS resolver (Google Public DNS JSON API). Useful where the host has no usable
 * system DNS. Returns A and AAAA answers; CNAME chains are followed by the resolver itself.
 */
export const dohResolver: Resolver = async (hostname) => {
  const query = async (type: "A" | "AAAA") => {
    const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=${type}`, {
      signal: AbortSignal.timeout(5000),
      headers: { accept: "application/dns-json" },
    });
    if (!res.ok) throw Object.assign(new Error(`DoH HTTP ${res.status}`), { code: "ESERVFAIL" });
    const body = (await res.json()) as { Status: number; Answer?: { type: number; data: string }[] };
    if (body.Status === 3) return []; // NXDOMAIN
    if (body.Status !== 0) throw Object.assign(new Error(`DoH status ${body.Status}`), { code: "ESERVFAIL" });
    const want = type === "A" ? 1 : 28;
    return (body.Answer ?? []).filter((a) => a.type === want).map((a) => a.data);
  };
  const [a, aaaa] = await Promise.all([query("A"), query("AAAA").catch(() => [] as string[])]);
  const all = [...a, ...aaaa];
  if (all.length === 0) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return all;
};

/** Caches answers for a short time so the crawler doesn't resolve the same CDN host hundreds of times. */
export function cachedResolver(inner: Resolver, ttlMs = 60_000): Resolver {
  const cache = new Map<string, { at: number; p: Promise<string[]> }>();
  return (host) => {
    const hit = cache.get(host);
    if (hit && Date.now() - hit.at < ttlMs) return hit.p;
    const p = inner(host);
    cache.set(host, { at: Date.now(), p });
    p.catch(() => cache.delete(host));
    return p;
  };
}

export interface SafeTarget {
  url: string;
  hostname: string;
  /** Addresses the hostname resolved to at validation time (all were checked). */
  addresses: string[];
}

export interface ValidateOptions {
  resolver?: Resolver;
  blockedHostnames?: readonly string[];
  timeoutMs?: number;
}

/**
 * Normalise a user-submitted URL and prove it points at the public internet.
 * Throws AppError with a user-safe message otherwise.
 */
export async function validatePublicUrl(input: unknown, opts: ValidateOptions = {}): Promise<SafeTarget> {
  if (typeof input !== "string") throw new AppError(400, "invalid_url", "Enter a website URL.");
  const norm = normalizeWebsiteUrl(input);
  if (!norm.ok) throw new AppError(400, "invalid_url", norm.error);

  const url = new URL(norm.url);
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new AppError(400, "invalid_url", "Only websites on the standard web ports (80 and 443) can be audited.");
  }
  if (isIP(norm.hostname) || isIP(norm.hostname.replace(/^\[|\]$/g, ""))) {
    throw new AppError(400, "invalid_url", "Enter the store's domain name rather than an IP address.");
  }
  if (isBlockedHostname(norm.hostname, opts.blockedHostnames)) {
    throw new AppError(400, "blocked_host", "That address can't be audited.");
  }

  const resolver = opts.resolver ?? systemResolver;
  const timeoutMs = opts.timeoutMs ?? 5000;
  let addresses: string[];
  try {
    addresses = await Promise.race([
      resolver(norm.hostname),
      new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("DNS timeout"), { code: "ETIMEOUT" })), timeoutMs)),
    ]);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "EAI_NONAME") {
      throw new AppError(422, "dns_not_found", `We couldn't find a website at ${norm.hostname}. Check the spelling and try again.`);
    }
    throw new AppError(503, "dns_failed", `We couldn't look up ${norm.hostname} right now. Please try again in a moment.`);
  }

  if (addresses.length === 0) {
    throw new AppError(422, "dns_not_found", `We couldn't find a website at ${norm.hostname}.`);
  }
  // Every resolved address must be public; one private answer is enough to refuse (DNS-rebinding defence).
  if (addresses.some(isBlockedAddress)) {
    throw new AppError(400, "blocked_host", "That address points to a private or reserved network and can't be audited.");
  }

  return { url: norm.url, hostname: norm.hostname, addresses };
}
