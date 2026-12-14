import type { NextConfig } from "next";

/**
 * The Convex deployment's HTTP site, where the agent API (/api/v1/*) lives.
 * NEXT_PUBLIC_CONVEX_SITE_URL wins; otherwise it is NEXT_PUBLIC_CONVEX_URL with
 * `.convex.cloud` turned into `.convex.site`.
 */
function convexSiteUrl(): string | null {
  const explicit = process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const cloud = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (cloud && cloud.includes(".convex.cloud")) return cloud.replace(".convex.cloud", ".convex.site").replace(/\/+$/, "");
  return null;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The dev tools' "N" badge: the bottom left holds the account pills, so it starts in the empty top right.
  devIndicators: { position: "top-right" },
  async rewrites() {
    const site = convexSiteUrl();
    // holo.build/api/v1/* reaches the Convex HTTP routes, so agents need one address.
    return site ? [{ source: "/api/v1/:path*", destination: `${site}/api/v1/:path*` }] : [];
  },
};

export default nextConfig;
