/**
 * The Content-Security-Policy's shape. Its first job is to keep page code from
 * reaching any host but this site and the one Convex deployment the build was
 * configured for, so connect-src is pinned exactly.
 */
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";
import { contentSecurityPolicy, convexOrigins, convexSiteUrl, policyDirectives, securityHeaders } from "../src/csp";

const CLOUD = "https://happy-otter-123.convex.cloud";
const SITE = "https://happy-otter-123.convex.site";

function parse(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (!name) continue;
    expect(out.has(name), `${name} appears once`).toBe(false);
    out.set(name, sources);
  }
  return out;
}

const production = parse(contentSecurityPolicy({ convexUrl: CLOUD, convexSiteUrl: convexSiteUrl({ NEXT_PUBLIC_CONVEX_URL: CLOUD }), development: false }));
const development = parse(contentSecurityPolicy({ convexUrl: CLOUD, convexSiteUrl: SITE, development: true }));

describe("connect-src", () => {
  it("names this site and the configured Convex deployment, and nothing else", () => {
    expect(production.get("connect-src")).toEqual(["'self'", CLOUD, "wss://happy-otter-123.convex.cloud", SITE]);
  });

  it("has no wildcard host and no bare scheme", () => {
    for (const policy of [production, development]) {
      for (const source of policy.get("connect-src") ?? []) {
        expect(source).not.toContain("*");
        expect(source, source).not.toMatch(/^[a-z][a-z0-9+.-]*:$/i); // https:, wss:, data:, blob:
      }
    }
  });

  it("follows an explicit site address", () => {
    const site = "https://api.example.test";
    expect(convexSiteUrl({ NEXT_PUBLIC_CONVEX_URL: CLOUD, NEXT_PUBLIC_CONVEX_SITE_URL: `${site}/` })).toBe(site);
    expect(convexOrigins(CLOUD, site)).toEqual([CLOUD, "wss://happy-otter-123.convex.cloud", site]);
  });

  it("is only this site when no deployment is configured", () => {
    expect(parse(contentSecurityPolicy({ development: false })).get("connect-src")).toEqual(["'self'"]);
  });

  it("uses plain sockets for a local backend", () => {
    expect(convexOrigins("http://127.0.0.1:3210", "http://127.0.0.1:3211")).toEqual(["http://127.0.0.1:3210", "ws://127.0.0.1:3210", "http://127.0.0.1:3211"]);
  });

  it("refuses an address that is not one http(s) host", () => {
    expect(() => convexOrigins("wss://happy-otter-123.convex.cloud", null)).toThrow();
    expect(() => convexOrigins("not an address", null)).toThrow();
  });
});

describe("the rest of the policy", () => {
  it("blocks plugins, frames, workers and framing", () => {
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("child-src")).toEqual(["'none'"]);
    expect(production.get("worker-src")).toEqual(["'none'"]);
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'self'"]);
    expect(production.get("form-action")).toEqual(["'self'"]);
  });

  it("never names another host outside connect-src", () => {
    for (const [name, sources] of production) {
      if (name === "connect-src") continue;
      for (const source of sources) expect(source, `${name} ${source}`).toMatch(/^'[a-z-]+'$/);
    }
  });

  it("allows eval only in development", () => {
    for (const sources of production.values()) {
      expect(sources).not.toContain("'unsafe-eval'");
      expect(sources).not.toContain("'wasm-unsafe-eval'");
    }
    expect(development.get("script-src")).toContain("'unsafe-eval'");
  });

  it("starts from default-src 'self'", () => {
    expect(policyDirectives({ development: false })[0]).toEqual(["default-src", ["'self'"]]);
  });
});

describe("headers", () => {
  it("report the policy unless told to enforce it", () => {
    const names = (enforce: boolean) => securityHeaders({ development: false, enforce }).map((h) => h.key);
    expect(names(false)).toEqual(["Content-Security-Policy-Report-Only", "X-Content-Type-Options", "Referrer-Policy"]);
    expect(names(true)).toEqual(["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy"]);
  });

  it("are set on every route by next.config.ts", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(2);
    expect(rules[0]!.source).toBe("/:path*");
    const keys = rules[0]!.headers.map((h) => h.key);
    expect(keys).toContain("X-Content-Type-Options");
    expect(keys.some((k) => k.startsWith("Content-Security-Policy"))).toBe(true);
    expect(rules[1]).toEqual({
      source: "/",
      headers: [
        { key: "Vary", value: "Accept" },
        { key: "Link", value: '</build>; rel="help"' },
      ],
    });
  });
});
