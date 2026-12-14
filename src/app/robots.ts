import type { MetadataRoute } from "next";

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

// Holo has no public name yet. Until the sovereign gives it one, search
// engines are asked to stay out of every address it is deployed at. Link
// previews may read the front page, invitations and the preview pictures,
// and nothing else.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", disallow: "/" },
      { userAgent: PREVIEW_AGENTS, allow: ["/$", "/opengraph-image", "/twitter-image", "/invite/"], disallow: "/" },
    ],
  };
}
