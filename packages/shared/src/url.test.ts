import { describe, expect, it } from "vitest";
import { normalizeWebsiteUrl } from "./url.js";

describe("normalizeWebsiteUrl", () => {
  it.each([
    ["example.com", "https://example.com/"],
    ["  https://Shop.Example.com/collections/rings  ", "https://shop.example.com/collections/rings"],
    ["http://example.in", "http://example.in/"],
    ["example.com/#top", "https://example.com/"],
    ["www.brand.co.uk/?ref=x", "https://www.brand.co.uk/?ref=x"],
  ])("accepts %s", (input, expected) => {
    const r = normalizeWebsiteUrl(input);
    expect(r.ok && r.url).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "ftp://example.com",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "localhost",
    "http://localhost:3000",
    "127.0.0.1",
    "http://169.254.169.254/latest",
    "http://[::1]/",
    "https://user:pass@example.com",
    "exa mple.com",
    "https://-bad-.com",
    "https://example.c",
  ])("rejects %s", (input) => {
    expect(normalizeWebsiteUrl(input).ok).toBe(false);
  });

  it("treats host:port as a domain, not a scheme", () => {
    expect(normalizeWebsiteUrl("localhost:3000")).toMatchObject({ ok: false, error: "Enter a full domain, for example yourstore.com." });
    expect(normalizeWebsiteUrl("shop.example.com:443/x")).toMatchObject({ ok: true, url: "https://shop.example.com/x" });
  });
});
