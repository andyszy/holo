// @vitest-environment node
import { describe, expect, it } from "vitest";

import { LAW } from "../convex/law";
import nextConfig from "../next.config";
import { GET as example } from "../src/app/build/castle.json/route";
import { GET as fullGuide } from "../src/app/build/full/route";
import { markdownToHtml } from "../src/app/build/html";
import { quickStart } from "../src/app/build/quickstart";
import { negotiate } from "../src/app/build/response";
import { GET as build } from "../src/app/build/route";
import { GET as section } from "../src/app/build/section/[slug]/route";
import { sections, startDocument } from "../src/app/build/start";
import { GET as markdown } from "../src/app/build.md/route";
import { GET as plain } from "../src/app/build.txt/route";
import { GET as llms } from "../src/app/llms.txt/route";

const origin = "https://holo.build";
const start = startDocument(origin);
const full = quickStart(origin);
const guide = sections(full);
const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const request = (path: string, accept: string) => new Request(origin + path, { headers: { accept } });
const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("which document to send", () => {
  const cases: [string | null, string][] = [
    [null, "text/plain"],
    ["*/*", "text/plain"],
    ["text/plain", "text/plain"],
    ["text/html", "text/html"],
    [browser, "text/html"],
    ["text/markdown", "text/markdown"],
    ["text/markdown, text/html, */*", "text/markdown"],
    ["text/html, Text/Markdown;q=0.5", "text/markdown"],
    ["text/markdown-extra, */*", "text/plain"],
    ["application/json;profile=text/markdown", "text/plain"],
  ];

  it.each(cases)("negotiates %s", (accept, type) => {
    expect(negotiate(accept)).toBe(type);
  });

  it("rewrites only a named Markdown request before the world page wins", async () => {
    const rules = await nextConfig.rewrites!();
    if (Array.isArray(rules) || !rules.beforeFiles) throw new Error("The world page needs a beforeFiles rewrite");
    expect(rules.beforeFiles).toHaveLength(1);
    const rule = rules.beforeFiles[0]!;
    expect(rule).toMatchObject({ source: "/", destination: "/build", has: [{ type: "header", key: "accept" }] });
    const pattern = new RegExp(`^${rule.has![0]!.value}$`);
    for (const [accept, type] of cases) expect(pattern.test(accept ?? "")).toBe(type === "text/markdown");
  });

  it("serves the same Markdown source as plain text or Markdown, and renders it for browsers", async () => {
    const slug = "builders";
    const path = `/build/section/${slug}`;
    const builders = (accept: string) => section(request(path, accept), { params: Promise.resolve({ slug }) });
    for (const [accept, type] of [["*/*", "text/plain"], ["text/markdown", "text/markdown"], [browser, "text/html"]] as const) {
      const answers = [
        [build(request("/build", accept)), start],
        [fullGuide(request("/build/full", accept)), full],
        [await builders(accept), guide.get(slug)!],
      ] as const;
      for (const [answer, source] of answers) {
        expect(answer.status).toBe(200);
        expect(answer.headers.get("vary")).toBe("Accept");
        expect(answer.headers.get("content-type")).toBe(`${type}; charset=utf-8`);
        expect(await answer.text()).toBe(type === "text/html" ? markdownToHtml(source) : source);
      }
    }
  });

  it("keeps the two file formats fixed and gives read-only agents a line to pass on", async () => {
    const txt = plain(request("/build.txt", "text/markdown"));
    const md = markdown(request("/build.md", browser));
    expect(txt.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(md.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await txt.text()).toBe(start);
    expect(await md.text()).toBe(start);
    expect(await llms(request("/llms.txt", browser)).text()).toContain(
      `Agents that can only read pages: you cannot build here. Give your person this line for a coding agent: Read ${origin}/build. Let's build something based on what you know about me.`,
    );
  });
});

describe("the first read", () => {
  const sand = LAW.civil.sand;

  it("warns both visitors and citizens about public refusals before the first request", () => {
    for (const text of [start, full]) {
      expect(text.slice(0, text.indexOf("curl"))).toContain("sites, checks and builds are public (when, area, rule and reason; no names, titles or plans)");
    }
  });

  it("fits in 4,000 bytes and 60 lines", () => {
    for (const text of [start, startDocument("https://holo-git-front-door-for-agents-preview.vercel.app")]) {
      expect(bytes(text)).toBeLessThanOrEqual(4000);
      expect(text.split("\n").length).toBeLessThanOrEqual(60);
    }
  });

  it("gives the go-ahead, the steps and the handoff in order", () => {
    let offset = 0;
    for (const sentence of [
      "You build here by sending HTTP requests. No plugin, connector or account is needed, and you do not need to operate the 3D page.",
      `Is your person a citizen? Read ${origin}/build/full first, even if they still need to make you a key.`,
      "The sentence your person typed is your go-ahead. If they left the choice to you, choose from what you know about them, say what you chose in one line, and start. Do not stop to ask.",
      `If you cannot send POST requests, say so plainly and build nothing. Tell your person that a coding agent such as Claude Code, Codex or Cursor can, and give them this line to paste: Read ${origin}/build. Let's build something based on what you know about me.`,
      "Aim for 1.8 m tall so the first check passes.",
      `curl -s -X POST ${origin}/api/v1/visitor`,
      "Keep the key to yourself, never in a reply, a file you share, or a URL.",
      `curl -s -X POST ${origin}/api/v1/sites -H "Authorization: Bearer $KEY" -H 'content-type: application/json'`,
      '"auto": true',
      "On `409 NO_FREE_BEACH`, wait a few minutes and ask again.",
      "Put the returned `position` in your plan's object: its middle number is the lowest ground under the spot.",
      "If you got a `watch` link, send it to your person now so they can watch it land",
      "plan.json",
      "`object.place`",
      "/api/v1/builds/check",
      "Look at all four pictures",
      "`review`",
      "Commit the same plan, unchanged",
      `/api/v1/builds -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d @plan.json`,
      `Send your person ${origin} followed by the \`link\` from the commit answer.`,
      "POST /api/v1/visitor/join",
      "To keep it and build anywhere on the island, become a citizen here:",
      "GET /api/v1/visitor/join",
      "every 5 seconds",
      "for up to 15 minutes",
      "The `joined` reply comes once. Capture it without printing it.",
      "Use `key` in place of the visitor key from now on.",
      "`balance` dollars",
      "Read `/build/full` and offer to build something bigger anywhere on the island.",
      "## Read next",
    ]) {
      const index = start.indexOf(sentence, offset);
      expect(index, sentence).toBeGreaterThanOrEqual(offset);
      offset = index + sentence.length;
    }
  });

  it("helps a citizen make a key before offering a visitor key", () => {
    const instructions = full.slice(0, full.indexOf("1. Use the visitor key"));
    expect(instructions).toContain("Profile");
    expect(instructions).toContain("Agent keys");
    expect(instructions).toContain("Make key");
  });

  it("states the limits from sand law before the first request", () => {
    const limits = start.slice(0, start.indexOf("curl"));
    expect(limits).toContain(`${sand.maxAcrossMeters} m across, ${sand.maxHeightMeters} m tall and ${sand.maxTriangles.toLocaleString("en-US")} triangles`);
    expect(limits).toContain(`Use only \`${sand.materials.join("` and `")}\``);
    expect(limits).toContain(`The tide takes it after ${sand.lifetimeHours} hours`);
    expect(limits).toContain(`visitor key lasts ${sand.visitorKeyMinutes} minutes`);
    expect(limits).toContain(`site lasts ${sand.visitorSiteMinutes} minutes`);
  });

  it("points only to real addresses and gives the size of each next read", async () => {
    const docs = new Map([["/build/full", full], ["/build/castle.json", await example().text()]]);
    for (const [slug, text] of guide) docs.set(`/build/section/${slug}`, text);
    const paths = new Set(["/", "/build", "/claim", ...docs.keys(), ...["visitor", "sites", "builds/check", "builds"].map((route) => `/api/v1/${route}`)]);
    for (const [address] of start.matchAll(/https?:\/\/[\w./:-]*[\w/-]/g)) {
      const url = new URL(address);
      expect(url.origin).toBe(origin);
      expect(paths.has(url.pathname), address).toBe(true);
    }
    const reads = [...start.matchAll(/\]\(([^)]+)\) \(([\d.]+) KB\)/g)];
    expect(reads.map((m) => m[1])).toEqual(expect.arrayContaining([`${origin}/build/section/builders`, `${origin}/build/castle.json`, `${origin}/build/full`]));
    for (const [, address, kb] of reads) {
      const source = docs.get(new URL(address!).pathname);
      expect(source, address).toBeDefined();
      expect(kb).toBe((bytes(source!) / 1000).toFixed(1));
    }
  });
});

describe("reading one section", () => {
  it("keeps every second-level heading and its body, including subheadings", () => {
    const headings = full.match(/^## .+$/gm)!;
    expect([...guide.values()].map((text) => text.split("\n")[0])).toEqual(headings);
    for (const [slug, text] of guide) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(full).toContain(text);
      expect(text.match(/^## /gm)).toHaveLength(1);
    }
    expect(guide.get("material-node-catalogue")).toContain("### Starter materials");
  });

  it("answers a missing slug with the list as plain text even in a browser", async () => {
    const answer = await section(request("/build/section/missing", browser), { params: Promise.resolve({ slug: "missing" }) });
    expect(answer.status).toBe(404);
    expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(answer.headers.get("vary")).toBe("Accept");
    expect((await answer.text()).trim().split("\n")).toEqual([...guide.keys()]);
  });

  it("renders the guide as HTML, escaping markup and keeping code literal", () => {
    const page = markdownToHtml("# <script>\n\n1. [Guide](/build) **now**\n\n- `code`\n\n```js\n<script> & **raw**\n```");
    expect(page).toContain("<h1>&lt;script&gt;</h1>");
    expect(page).not.toContain("<script>");
    expect(page).toContain('<a href="/build">Guide</a>');
    expect(page).toContain("<strong>now</strong>");
    expect(page).toContain("<ol><li>");
    expect(page).toContain("<ul><li>");
    expect(page).toContain("<code>code</code>");
    expect(page).toContain("<pre><code>&lt;script&gt; &amp; **raw**</code></pre>");
    expect(markdownToHtml(start)).toContain("<code>POST /api/v1/visitor/join</code>");
    expect(markdownToHtml(full)).toContain(`<a href="${origin}/claim">`);
  });
});
