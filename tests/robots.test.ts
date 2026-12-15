import { afterEach, describe, expect, it, vi } from "vitest";
import robots, { PREVIEW_AGENTS } from "../src/app/robots";

const rules = () => {
  const all = robots().rules;
  return Array.isArray(all) ? all : [all];
};
const list = (value: string | string[] | undefined) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

afterEach(() => vi.unstubAllEnvs());

describe("robots.txt", () => {
  it("keeps crawlers out of every address but the public one", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://holo-preview.example");
    const everyone = rules().find((rule) => rule.userAgent === "*");
    expect(list(everyone?.disallow)).toEqual(["/"]);
  });

  it("lets every crawler read the public pages and the build guide", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const everyone = rules().find((rule) => rule.userAgent === "*");
    expect(list(everyone?.allow)).toContain("/");
    for (const open of ["/", "/build", "/llms.txt", "/api/"]) {
      expect(list(everyone?.disallow).some((path) => open.startsWith(path))).toBe(false);
    }
  });

  it("keeps pages made for one person out", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const everyone = rules().find((rule) => rule.userAgent === "*");
    expect(list(everyone?.disallow)).toEqual(["/invite/", "/claim", "/account", "/token/", "/preview"]);
  });

  it("lets link previews read an invitation", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const previews = rules().find((rule) => rule.userAgent === PREVIEW_AGENTS);
    expect(list(previews?.allow)).toContain("/invite/");
    expect(list(previews?.disallow)).not.toContain("/invite/");
  });
});
