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

/** The light panel on the right of a share card, where the thing stands. */
const PANEL = { left: 640, width: 560 };
/** The most room the thing takes in the panel, and where its base meets the ground (90 px above the card's foot). */
const THING = { width: 440, height: 430, ground: 540, mostScale: 2 };

/**
 * A thing's picture cut to what it shows (the renderer leaves clear space
 * around it), sized to fit the panel, and its place: centred, its base on the
 * ground line. Null when there is nothing in it to show.
 */
async function seat(picture: string): Promise<{ src: string; left: number; top: number; width: number; height: number } | null> {
  const comma = picture.indexOf(",");
  if (!picture.startsWith("data:image/") || comma < 0) return null;
  try {
    const { data, info } = await sharp(Buffer.from(picture.slice(comma + 1), "base64"))
      .trim()
      .png()
      .toBuffer({ resolveWithObject: true });
    if (!info.width || !info.height) return null;
    const scale = Math.min(THING.width / info.width, THING.height / info.height, THING.mostScale);
    const width = Math.round(info.width * scale);
    const height = Math.round(info.height * scale);
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      left: Math.round(PANEL.left + (PANEL.width - width) / 2),
      top: THING.ground - height,
      width,
      height,
    };
  } catch {
    return null;
  }
}

/**
 * A headline in the lower left, a quieter line under it (a \n breaks it), and holo.build. With
 * `picture` (a data URL of a thing drawn on a clear background, convex/share.ts),
 * the card splits: the island and the words on the left, and on the right the
 * thing on a warm light panel, standing on its shadow. The thing is never drawn
 * into the photo, whose light and scale it could not match.
 * `maxAge` is how long the card may be kept, in seconds: a share card's is short,
 * so a takedown reaches it soon (LAWS/natural/building.md, "Share links").
 */
export async function previewCard({
  headline,
  line,
  big = false,
  picture,
  maxAge = 86400,
}: {
  headline: string;
  line: string;
  big?: boolean;
  picture?: string;
  maxAge?: number;
}): Promise<Response> {
  const [src, medium, bold, thing] = await Promise.all([island, hanken(500), hanken(700), picture ? seat(picture) : null]);
  // Long headlines step down so a 24-letter name still fits on two lines; beside a thing the column is narrower.
  const size = big ? 132 : thing ? (headline.length > 36 ? 46 : headline.length > 22 ? 54 : 64) : headline.length > 38 ? 54 : headline.length > 30 ? 60 : 68;
  // The thing's shadow: about as wide as it is, flat, centred on the ground line.
  const shadow = thing ? Math.max(140, Math.min(480, Math.round(thing.width * 1.05))) : 0;
  const png = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", fontFamily: "Hanken Grotesk", color: "#fff" }}>
        {/* Beside a thing, the photo moves left so its tree stands in the half that shows. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain <img> only */}
        <img src={src} width={1200} height={630} alt="" style={{ position: "absolute", left: thing ? -300 : 0, top: 0, width: 1200, height: 630 }} />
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
        {thing && (
          <div style={{ position: "absolute", left: PANEL.left, top: 0, width: PANEL.width, height: 630, backgroundImage: "linear-gradient(180deg, #f6efe4 0%, #ead9c0 100%)" }} />
        )}
        {thing && (
          <div
            style={{
              position: "absolute",
              left: PANEL.left + (PANEL.width - shadow) / 2,
              top: THING.ground - Math.round(shadow * 0.07),
              width: shadow,
              height: Math.round(shadow * 0.14),
              backgroundImage: "radial-gradient(ellipse 50% 50% at 50% 50%, rgba(90, 60, 30, 0.35) 0%, rgba(90, 60, 30, 0) 100%)",
            }}
          />
        )}
        {thing && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain <img> only */}
            <img src={thing.src} width={thing.width} height={thing.height} alt="" style={{ position: "absolute", left: thing.left, top: thing.top, width: thing.width, height: thing.height }} />
          </>
        )}
        <div style={{ position: "absolute", left: 68, right: thing ? 600 : 68, bottom: 58, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", maxWidth: thing ? 540 : big ? 900 : 860, fontSize: size, fontWeight: 700, lineHeight: 1.04, letterSpacing: big ? -4 : -1.5, textShadow: SHADOW }}>
            {headline}
          </div>
          <div style={{ display: "flex", marginTop: big ? 10 : 18, fontSize: thing ? 30 : 38, fontWeight: 500, whiteSpace: "pre-line", lineHeight: 1.2, color: "rgba(255, 255, 255, 0.94)", textShadow: SHADOW }}>{line}</div>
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
  return new Response(new Uint8Array(jpeg), { headers: { "content-type": CARD_TYPE, "cache-control": `public, max-age=${Math.min(3600, maxAge)}, s-maxage=${maxAge}` } });
}
