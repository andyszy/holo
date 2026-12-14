/**
 * The picture a link preview shows: the island at the hour before sunset, with
 * words over the deep water in the lower left. Drawn with next/og and sent as a
 * JPEG, since WhatsApp shows no picture heavier than 600 KB and a photographic
 * PNG of this size weighs more than that.
 *
 * Server only. The still is public/og/island.jpg, captured read-only from the
 * real world (see the commit that added it).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";
import sharp from "sharp";

export const CARD_SIZE = { width: 1200, height: 630 };
export const CARD_TYPE = "image/jpeg";

const island = readFile(join(process.cwd(), "public/og/island.jpg"), "base64").then((b64) => `data:image/jpeg;base64,${b64}`);

/**
 * Hanken Grotesk, the product font, as the static TrueType files Google Fonts
 * serves (the renderer reads TrueType, not the WOFF2 next/font self-hosts).
 * Fetched once per server and kept.
 */
const fonts = new Map<number, Promise<ArrayBuffer>>();
function hanken(weight: number): Promise<ArrayBuffer> {
  let font = fonts.get(weight);
  if (!font) {
    font = (async () => {
      const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@${weight}`, { cache: "force-cache" })).text();
      const url = /src: url\((.+?)\) format\('(?:truetype|opentype)'\)/.exec(css)?.[1];
      if (!url) throw new Error("Google Fonts sent no TrueType file for Hanken Grotesk.");
      const res = await fetch(url, { cache: "force-cache" });
      if (!res.ok) throw new Error(`Hanken Grotesk ${weight}: ${res.status}`);
      return res.arrayBuffer();
    })();
    font.catch(() => fonts.delete(weight));
    fonts.set(weight, font);
  }
  return font;
}

const SHADOW = "0 2px 18px rgba(4, 10, 26, 0.55), 0 1px 3px rgba(4, 10, 26, 0.5)";

/** A headline in the lower left, a quieter line under it, and holo.build. */
export async function previewCard({ headline, line, big = false }: { headline: string; line: string; big?: boolean }): Promise<Response> {
  const [src, medium, bold] = await Promise.all([island, hanken(500), hanken(700)]);
  // Long headlines step down so a 24-letter name still fits on two lines.
  const size = big ? 132 : headline.length > 38 ? 54 : headline.length > 30 ? 60 : 68;
  const png = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", fontFamily: "Hanken Grotesk", color: "#fff" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain <img> only */}
        <img src={src} width={1200} height={630} alt="" style={{ position: "absolute", left: 0, top: 0, width: 1200, height: 630 }} />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: 1200,
            height: 630,
            backgroundImage: "radial-gradient(ellipse 95% 80% at 0% 100%, rgba(6, 12, 30, 0.78) 0%, rgba(6, 12, 30, 0.55) 45%, rgba(6, 12, 30, 0) 100%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: 1200,
            height: 630,
            backgroundImage: "linear-gradient(to top, rgba(6, 12, 30, 0.42) 0%, rgba(6, 12, 30, 0.12) 30%, rgba(6, 12, 30, 0) 48%)",
          }}
        />
        <div style={{ position: "absolute", left: 68, right: 68, bottom: 58, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", maxWidth: big ? 900 : 860, fontSize: size, fontWeight: 700, lineHeight: 1.04, letterSpacing: big ? -4 : -1.5, textShadow: SHADOW }}>
            {headline}
          </div>
          <div style={{ display: "flex", marginTop: big ? 10 : 18, fontSize: 38, fontWeight: 500, lineHeight: 1.2, color: "rgba(255, 255, 255, 0.94)", textShadow: SHADOW }}>{line}</div>
          <div style={{ display: "flex", marginTop: 22, fontSize: 28, fontWeight: 700, letterSpacing: 0.5, color: "rgba(255, 255, 255, 0.86)", textShadow: SHADOW }}>holo.build</div>
        </div>
      </div>
    ),
    {
      ...CARD_SIZE,
      fonts: [
        { name: "Hanken Grotesk", data: medium, weight: 500, style: "normal" },
        { name: "Hanken Grotesk", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
  const jpeg = await sharp(Buffer.from(await png.arrayBuffer()))
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(jpeg), { headers: { "content-type": CARD_TYPE, "cache-control": "public, max-age=3600, s-maxage=86400" } });
}
