/** Where Holo is served, for the absolute addresses link previews need. */
export const PUBLIC_ORIGIN = "https://holo.build";

/**
 * The origin of this deployment: NEXT_PUBLIC_SITE_URL when set, a Vercel
 * preview's own address, the local server in development, and holo.build otherwise.
 */
export function siteOrigin(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.NODE_ENV === "development") return `http://localhost:${process.env.PORT ?? 4317}`;
  return PUBLIC_ORIGIN;
}
