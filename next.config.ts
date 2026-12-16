import type { NextConfig } from "next";

import { convexSiteUrl, securityHeaders } from "./src/csp";

/**
 * Whether browsers enforce the Content-Security-Policy or only report what it
 * would block. Read when the site is built: HOLO_CSP_ENFORCE=1 enforces it.
 * Report-only until production has been watched long enough to trust it.
 */
const ENFORCE_CSP = process.env.HOLO_CSP_ENFORCE === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The dev tools' "N" badge: the bottom left holds the account pills, so it starts in the empty top right.
  devIndicators: { position: "top-right" },
  async rewrites() {
    const site = convexSiteUrl();
    // Next matches the whole header, case-sensitively. Match one named media type.
    const markdown = "text/markdown".replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
    // A watch link, /token/<code>, is served by one static page that reads the code in the browser (src/app/token/page.tsx).
    const token = { source: "/token/:code", destination: "/token" };
    return {
      beforeFiles: [
        {
          source: "/",
          has: [{ type: "header", key: "accept", value: `(?:.*,)?\\s*${markdown}\\s*(?:[;,].*)?` }],
          destination: "/build",
        },
      ],
      // holo.build/api/v1/* reaches the Convex HTTP routes, so agents need one address.
      afterFiles: site ? [token, { source: "/api/v1/:path*", destination: `${site}/api/v1/:path*` }] : [token],
      fallback: [],
    };
  },
  async headers() {
    // Every route, the API and the agent guide included: these headers only
    // change what a browser lets a page do, so curl and other servers see the
    // same bodies and status codes as before. See src/csp.ts for each source.
    const headers = securityHeaders({
      convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
      convexSiteUrl: convexSiteUrl(),
      development: process.env.NODE_ENV === "development",
      enforce: ENFORCE_CSP,
    });
    return [
      { source: "/:path*", headers },
      {
        source: "/",
        headers: [
          { key: "Vary", value: "Accept" },
          { key: "Link", value: '</build>; rel="help"' },
        ],
      },
    ];
  },
};

export default nextConfig;
