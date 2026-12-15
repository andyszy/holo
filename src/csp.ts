/**
 * The site's Content-Security-Policy, built once when next.config.ts loads.
 *
 * Its first job is to keep page code from talking to any host Holo does not
 * use: code merged with a law runs in every citizen's browser beside their
 * session, so `connect-src` names this site and the one Convex deployment the
 * build was configured for, and nothing else. Its second job is the usual
 * guard against injected script, frames and plugins.
 *
 * Why each source is here:
 * - script-src 'unsafe-inline': the App Router writes its page data into the
 *   HTML as inline <script> tags. Nonces would make every page render per
 *   request (no static pages, no CDN cache), and hashes would have to be taken
 *   from the built HTML after this file has already run. Law code is bundled
 *   into the site's own files, so 'self' admits it either way; the walls that
 *   hold it in are connect-src, img-src and the rest.
 * - script-src 'unsafe-eval' in development only: React rebuilds server error
 *   stacks with eval in `next dev`. A production build never gets it.
 * - style-src 'unsafe-inline': server-rendered style="" attributes and the
 *   invitation page's <style> tag. A style sheet can only fetch through
 *   img-src and font-src, which stay closed to other hosts.
 * - img-src 'self': the favicon and /og pictures. Nothing in the page draws an
 *   image from another host, a data: address or a blob.
 * - font-src 'self': next/font serves Hanken Grotesk from /_next/static/media.
 * - connect-src: the Convex socket (wss) and its HTTP calls (https, the leave
 *   request and session refresh, and mesh files from Convex storage), plus the
 *   deployment's HTTP site. Same-origin fetches (/api/v1/*, the cloud renderer's
 *   files, the palm fixture) are 'self'.
 * - media-src, worker-src, child-src 'none': the page plays only sound it
 *   synthesises, starts no workers and shows no frames.
 * - form-action 'self': every form is handled in script and posts nowhere.
 *   Billing leaves for Stripe by setting window.location, which is navigation,
 *   not a form post.
 */

export interface PolicyOptions {
  /** NEXT_PUBLIC_CONVEX_URL: the deployment's client address (`https://NAME.convex.cloud`). */
  convexUrl?: string;
  /** The deployment's HTTP site (`https://NAME.convex.site`), from {@link convexSiteUrl}. */
  convexSiteUrl?: string | null;
  /** True under `next dev`. */
  development: boolean;
}

/**
 * The Convex deployment's HTTP site, where the agent API (/api/v1/*) lives.
 * NEXT_PUBLIC_CONVEX_SITE_URL wins; otherwise it is NEXT_PUBLIC_CONVEX_URL with
 * `.convex.cloud` turned into `.convex.site`.
 */
export function convexSiteUrl(env: Record<string, string | undefined> = process.env): string | null {
  const explicit = env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const cloud = env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (cloud && cloud.includes(".convex.cloud")) return cloud.replace(".convex.cloud", ".convex.site").replace(/\/+$/, "");
  return null;
}

/** The origin of one configured address, refusing anything that is not a plain http(s) host. */
function originOf(address: string, what: string): URL {
  const url = new URL(address.trim());
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`${what} must be an http(s) address, got ${url.protocol}`);
  if (!url.hostname || url.hostname.includes("*")) throw new Error(`${what} must name one host`);
  return url;
}

/**
 * The origins the browser may reach at the Convex deployment: its client
 * address over http(s) and over the matching socket scheme, and its HTTP site.
 * Empty when no deployment is configured (the page then runs as a ghost).
 */
export function convexOrigins(convexUrl: string | undefined, siteUrl: string | null | undefined): string[] {
  const out: string[] = [];
  if (convexUrl?.trim()) {
    const cloud = originOf(convexUrl, "NEXT_PUBLIC_CONVEX_URL");
    out.push(cloud.origin, `${cloud.protocol === "https:" ? "wss:" : "ws:"}//${cloud.host}`);
  }
  if (siteUrl?.trim()) {
    const site = originOf(siteUrl, "The Convex site address").origin;
    if (!out.includes(site)) out.push(site);
  }
  return out;
}

/** The policy as directive name to sources, in the order it is sent. */
export function policyDirectives({ convexUrl, convexSiteUrl: site, development }: PolicyOptions): [string, string[]][] {
  return [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'"]],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'", ...convexOrigins(convexUrl, site)]],
    ["media-src", ["'none'"]],
    ["worker-src", ["'none'"]],
    ["child-src", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
}

/** The policy as one header value. */
export function contentSecurityPolicy(options: PolicyOptions): string {
  return policyDirectives(options)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/**
 * Every header the site adds to each response. `enforce` false sends the
 * policy as Content-Security-Policy-Report-Only: browsers report what it would
 * block and block nothing.
 */
export function securityHeaders(options: PolicyOptions & { enforce: boolean }): { key: string; value: string }[] {
  return [
    { key: options.enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
