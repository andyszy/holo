import type { MetadataRoute } from "next";
import { PUBLIC_ORIGIN, siteOrigin } from "./site";

/**
 * The link-preview fetchers of the apps people share links in, by the token
 * each service documents (or, where it documents none, the one its fetcher sends):
 *
 * - facebookexternalhit: Facebook and Messenger shares
 *   (developers.facebook.com/docs/sharing/webmasters/web-crawlers). Apple
 *   Messages documents no agent of its own; its preview fetcher's user agent
 *   carries "facebookexternalhit/1.1 Facebot Twitterbot/1.0", so these two cover it.
 * - Twitterbot: X cards (X's cards documentation).
 * - LinkedInBot: LinkedIn shares (LinkedIn documents none; this is the token its fetcher sends).
 * - Discordbot: Discord embeds (support.discord.com, "About Discord Link Previews and the Discordbot").
 * - WhatsApp: WhatsApp previews (developers.facebook.com, WhatsApp "Link previews").
 * - Slackbot-LinkExpanding: Slack unfurls (api.slack.com/robots). Slack says it does not read
 *   robots.txt, so this line only records the intent.
 */
export const PREVIEW_AGENTS = ["facebookexternalhit", "Twitterbot", "LinkedInBot", "Discordbot", "WhatsApp", "Slackbot-LinkExpanding"];

// The sovereign opened the doors on 2026-12-15: search engines, AI assistants
// fetching for their person and other crawlers may read the world's public
// pages, the build guide among them. Pages made for one person stay out:
// invitations, claiming, the account page, an agent's watch link and previews.
// Link previews may still read an invitation, so its card shows where it is shared.
// A share link (/b/) is public, so its card shows on every deployment that previews allow.
// Every other address Holo is deployed at (previews, rehearsals) stays closed to crawlers.
const PERSONAL = ["/invite/", "/claim", "/account", "/token/", "/preview"];

export default function robots(): MetadataRoute.Robots {
  if (siteOrigin() !== PUBLIC_ORIGIN) {
    return {
      rules: [
        { userAgent: "*", disallow: "/" },
        { userAgent: PREVIEW_AGENTS, allow: ["/$", "/opengraph-image", "/twitter-image", "/invite/", "/b/"], disallow: "/" },
      ],
    };
  }
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PERSONAL },
      { userAgent: PREVIEW_AGENTS, allow: ["/", "/invite/"], disallow: PERSONAL.filter((path) => path !== "/invite/") },
    ],
  };
}
