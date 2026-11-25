import { describe, expect, it } from "vitest";
import { isBlockedAddress, isBlockedHostname, validatePublicUrl, type Resolver } from "../src/services/urlSafety.js";

const fixed = (map: Record<string, string[]>): Resolver => async (h) => {
  if (!(h in map)) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return map[h]!;
};

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "2002:7f00:1::",
    "2001:db8::1", "not-an-ip",
  ])("blocks %s", (a) => expect(isBlockedAddress(a)).toBe(true));

  it.each(["93.184.216.34", "142.250.183.14", "2606:4700::6810:84e5", "::ffff:93.184.216.34", "2a00:1450:4001:82a::200e"])(
    "allows %s",
    (a) => expect(isBlockedAddress(a)).toBe(false),
  );
});

describe("isBlockedHostname", () => {
  it.each(["localhost", "app.localhost", "printer.local", "metadata.google.internal", "db.internal", "router.home.arpa"])(
    "blocks %s",
    (h) => expect(isBlockedHostname(h)).toBe(true),
  );
  it("respects the configured blocklist", () => {
    expect(isBlockedHostname("shop.competitor.com", ["competitor.com"])).toBe(true);
    expect(isBlockedHostname("mycompetitor.com", ["competitor.com"])).toBe(false);
  });
});

describe("validatePublicUrl", () => {
  const resolver = fixed({
    "shop.example.org": ["93.184.216.34"],
    "rebind.example.org": ["93.184.216.34", "127.0.0.1"],
    "metadata-alias.example.org": ["169.254.169.254"],
    "v6only.example.org": ["2606:4700::6810:84e5"],
  });

  it("normalises and accepts a public site", async () => {
    const t = await validatePublicUrl("shop.example.org/collections", { resolver });
    expect(t.url).toBe("https://shop.example.org/collections");
    expect(t.addresses).toEqual(["93.184.216.34"]);
  });

  it("accepts IPv6-only public sites", async () => {
    await expect(validatePublicUrl("https://v6only.example.org", { resolver })).resolves.toMatchObject({ hostname: "v6only.example.org" });
  });

  it.each([
    ["rebind.example.org", "blocked_host"],
    ["metadata-alias.example.org", "blocked_host"],
    ["http://localhost", "invalid_url"],
    ["http://169.254.169.254/latest/meta-data", "invalid_url"],
    ["https://shop.example.org:8443", "invalid_url"],
    ["https://shop.example.org:22", "invalid_url"],
    ["gopher://shop.example.org", "invalid_url"],
    ["https://nope.example.org", "dns_not_found"],
    ["https://metadata.google.internal", "blocked_host"],
  ])("rejects %s with %s", async (input, code) => {
    await expect(validatePublicUrl(input, { resolver })).rejects.toMatchObject({ code });
  });

  it("rejects non-string input", async () => {
    await expect(validatePublicUrl(42, { resolver })).rejects.toMatchObject({ code: "invalid_url" });
  });

  it("times out slow DNS", async () => {
    const slow: Resolver = () => new Promise(() => {});
    await expect(validatePublicUrl("shop.example.org", { resolver: slow, timeoutMs: 20 })).rejects.toMatchObject({ code: "dns_failed" });
  });
});
