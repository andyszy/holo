/**
 * A small Markdown reader for the law files: headings, paragraphs, bullet and
 * numbered lists (nested by indentation), fenced code, `code`, **bold**,
 * *emphasis* and [links](...). Nothing else, and never raw HTML: the result is
 * a tree of plain values that the drawer turns into React elements, so text
 * from a law file can only ever become text.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  /** `href` is kept only for http(s) and relative targets; anything else is null and renders as plain text. */
  | { t: "link"; href: string | null; c: Inline[] };

export type Block =
  | { t: "heading"; level: number; c: Inline[] }
  | { t: "paragraph"; c: Inline[] }
  | { t: "list"; ordered: boolean; start: number; items: Block[][] }
  | { t: "code"; v: string };

/** The YAML front matter's text and the rest of the file. */
export function splitFrontMatter(text: string): { frontMatter: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { frontMatter: null, body: text };
  return { frontMatter: m[1] ?? "", body: text.slice(m[0].length) };
}

/** The file's title (its first `# ` heading) and its body without the front matter or that heading. */
export function splitTitle(text: string): { title: string | null; body: string } {
  const { body } = splitFrontMatter(text);
  const lines = body.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const m = /^#\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) return { title: plainText(parseInline(m[1] ?? "")), body: [...lines.slice(0, i), ...lines.slice(i + 1)].join("\n") };
  }
  return { title: null, body };
}

/** A safe target for a link: http(s) or relative. Null for `javascript:`, `data:`, `mailto:` and every other scheme. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^https?:\/\//i.test(h)) return h;
  // Relative: no scheme before the first slash, question mark or hash.
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return null;
  if (h.startsWith("//")) return null;
  return h;
}

const ESCAPABLE = "\\`*_{}[]()#+-.!|>~";

/** Inline Markdown into a tree. Unmatched markers stay as text. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", v: text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "\\" && i + 1 < src.length && ESCAPABLE.includes(src[i + 1]!)) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      let run = 0;
      while (src[i + run] === "`") run++;
      const fence = "`".repeat(run);
      const end = src.indexOf(fence, i + run);
      if (end !== -1) {
        flush();
        let v = src.slice(i + run, end);
        if (v.length > 1 && v.startsWith(" ") && v.endsWith(" ") && v.trim()) v = v.slice(1, -1);
        out.push({ t: "code", v });
        i = end + run;
        continue;
      }
      text += fence;
      i += run;
      continue;
    }
    if ((ch === "*" || ch === "_") && src[i + 1] === ch) {
      const close = findClose(src, i + 2, ch + ch);
      if (close !== -1) {
        flush();
        out.push({ t: "strong", c: parseInline(src.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }
    if (ch === "*" && src[i + 1] !== "*" && src[i + 1] !== undefined && !/\s/.test(src[i + 1]!)) {
      const close = findEm(src, i + 1);
      if (close !== -1) {
        flush();
        out.push({ t: "em", c: parseInline(src.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }
    if (ch === "[") {
      const link = readLink(src, i);
      if (link) {
        flush();
        out.push({ t: "link", href: safeHref(link.href), c: parseInline(link.label) });
        i = link.end;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

/** The next `marker` at or after `from` that closes a span with something in it, skipping code spans. */
function findClose(src: string, from: number, marker: string): number {
  let i = from;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "`") {
      let run = 0;
      while (src[i + run] === "`") run++;
      const end = src.indexOf("`".repeat(run), i + run);
      i = end === -1 ? i + run : end + run;
      continue;
    }
    if (src.startsWith(marker, i) && i > from && !/\s/.test(src[i - 1]!)) return i;
    i++;
  }
  return -1;
}

/** A single `*` that closes emphasis: not doubled, not after a space. */
function findEm(src: string, from: number): number {
  for (let i = from + 1; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] === "`") return -1;
    if (src[i] === "*") {
      if (src[i + 1] === "*") return -1;
      return /\s/.test(src[i - 1]!) ? -1 : i;
    }
  }
  return -1;
}

function readLink(src: string, at: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  let i = at;
  for (; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] === "[") depth++;
    else if (src[i] === "]" && --depth === 0) break;
  }
  if (i >= src.length || src[i + 1] !== "(") return null;
  const close = src.indexOf(")", i + 2);
  if (close === -1) return null;
  const target = src.slice(i + 2, close).trim();
  // [label](url "title"): keep the url.
  const href = /^<?([^\s>]*)>?/.exec(target)?.[1] ?? "";
  if (!href) return null;
  return { label: src.slice(at + 1, i), href, end: close + 1 };
}

const BULLET = /^( {0,3})([-*+])(\s+|$)/;
const NUMBERED = /^( {0,3})(\d{1,9})[.)](\s+|$)/;
const FENCE = /^ {0,3}(```|~~~)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

function listMarker(line: string): { ordered: boolean; start: number; width: number } | null {
  const b = BULLET.exec(line);
  if (b) return { ordered: false, start: 1, width: b[0].length || b[1]!.length + 2 };
  const n = NUMBERED.exec(line);
  if (n) return { ordered: true, start: Number(n[2]), width: n[0].length || n[1]!.length + n[2]!.length + 2 };
  return null;
}

const indentOf = (line: string) => /^ */.exec(line)![0].length;

/** Block Markdown into a tree. */
export function parseMarkdown(src: string): Block[] {
  return parseBlocks(src.replace(/\t/g, "    ").split(/\r?\n/));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ t: "code", v: body.join("\n") });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ t: "heading", level: h[1]!.length, c: parseInline(h[2]!) });
      i++;
      continue;
    }
    const marker = listMarker(line);
    if (marker) {
      const list: Block & { t: "list" } = { t: "list", ordered: marker.ordered, start: marker.start, items: [] };
      const base = indentOf(line);
      while (i < lines.length) {
        const first = lines[i]!;
        const m = listMarker(first);
        if (!m || m.ordered !== list.ordered || indentOf(first) !== base) break;
        const content = base + m.width;
        const item: string[] = [first.slice(content)];
        i++;
        while (i < lines.length) {
          const next = lines[i]!;
          if (!next.trim()) {
            // A blank line ends the item unless the next line is still indented into it.
            const after = lines.slice(i + 1).find((l) => l.trim());
            if (after !== undefined && indentOf(after) >= content) {
              item.push("");
              i++;
              continue;
            }
            break;
          }
          if (indentOf(next) >= content) {
            item.push(next.slice(content));
            i++;
            continue;
          }
          // A lazy continuation line: plain text, not a new block.
          if (indentOf(next) > base && !listMarker(next) && !HEADING.test(next) && !FENCE.test(next)) {
            item.push(next.trim());
            i++;
            continue;
          }
          break;
        }
        list.items.push(parseBlocks(item));
        // Blank lines between items of the same list.
        let j = i;
        while (j < lines.length && !lines[j]!.trim()) j++;
        const resume = lines[j];
        if (j > i && resume !== undefined && listMarker(resume) && indentOf(resume) === base) i = j;
      }
      blocks.push(list);
      continue;
    }
    // A paragraph: lines up to a blank line or the start of another block.
    const para: string[] = [];
    while (i < lines.length) {
      const l = lines[i]!;
      if (!l.trim() || FENCE.test(l) || HEADING.test(l) || (para.length > 0 && listMarker(l))) break;
      para.push(l.trim());
      i++;
    }
    blocks.push({ t: "paragraph", c: parseInline(para.join(" ")) });
  }
  return blocks;
}

/** The words of an inline tree, without any markup. */
export function plainText(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === "text" || n.t === "code" ? n.v : plainText(n.c))).join("");
}

/** Every text node in a block tree, for checking that no markup leaked through. */
export function textNodes(blocks: Block[]): string[] {
  const out: string[] = [];
  const inline = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.t === "text") out.push(n.v);
      else if (n.t !== "code") inline(n.c);
    }
  };
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.t === "heading" || b.t === "paragraph") inline(b.c);
      else if (b.t === "list") b.items.forEach(walk);
    }
  };
  walk(blocks);
  return out;
}

/** Every link in a block tree. */
export function links(blocks: Block[]): { href: string | null; label: string }[] {
  const out: { href: string | null; label: string }[] = [];
  const inline = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.t === "link") out.push({ href: n.href, label: plainText(n.c) });
      if (n.t !== "text" && n.t !== "code") inline(n.c);
    }
  };
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.t === "heading" || b.t === "paragraph") inline(b.c);
      else if (b.t === "list") b.items.forEach(walk);
    }
  };
  walk(blocks);
  return out;
}

/**
 * The first sentence of the first paragraph that reads as prose (at least six
 * words), for a law's row in the list. The charter's dateline is skipped.
 */
export function firstSentence(blocks: Block[]): string {
  for (const b of blocks) {
    if (b.t !== "paragraph") continue;
    const text = plainText(b.c).trim();
    if ((text.match(/[A-Za-z]{2,}/g) ?? []).length < 6) continue;
    const m = /^.*?[.!?](?=\s+[A-Z“"(]|$)/.exec(text);
    return m ? m[0] : text;
  }
  return "";
}
