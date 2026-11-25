/**
 * Syntactic URL normalisation shared by the browser and the API.
 *
 * This is NOT a security boundary. It only rejects obviously malformed input so
 * the UI can give instant feedback. The API performs the authoritative checks
 * (DNS resolution, private-range blocking, port restrictions) server-side.
 */

export const MAX_URL_LENGTH = 2048;

export type NormalizeResult =
  | { ok: true; url: string; hostname: string }
  | { ok: false; error: string };

const HOSTNAME_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;

export function normalizeWebsiteUrl(input: string): NormalizeResult {
  const raw = (input ?? "").trim();
  if (!raw) return { ok: false, error: "Enter a website URL." };
  if (raw.length > MAX_URL_LENGTH) return { ok: false, error: "That URL is too long." };
  if (/\s/.test(raw)) return { ok: false, error: "URLs can't contain spaces." };

  // Accept "example.com" as well as "https://example.com".
  // "shop.com:8080" or "localhost:3000" is a host and port, not a scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/:?#]+:\d+(?:[/?#]|$)/.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) {
    return { ok: false, error: "Only http:// and https:// websites can be audited." };
  }
  const candidate = hasScheme ? raw : `https://${raw}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "That doesn't look like a valid website address." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// websites can be audited." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded usernames or passwords aren't allowed." };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) return { ok: false, error: "That URL has no domain name." };

  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith("[");
  if (isIpLiteral) {
    return { ok: false, error: "Enter the store's domain name rather than an IP address." };
  }

  const labels = hostname.split(".");
  if (labels.length < 2 || !labels.every((l) => HOSTNAME_LABEL.test(l))) {
    return { ok: false, error: "Enter a full domain, for example yourstore.com." };
  }
  const tld = labels[labels.length - 1]!;
  if (!/^(xn--[a-z0-9-]+|[a-z]{2,63})$/i.test(tld)) {
    return { ok: false, error: "That domain ending doesn't look valid." };
  }

  parsed.hash = "";
  parsed.hostname = hostname;
  return { ok: true, url: parsed.toString(), hostname };
}
