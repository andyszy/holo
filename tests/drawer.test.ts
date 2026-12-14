/**
 * The drawer's plain functions: the Markdown reader on every law file and the
 * charter, the front matter as rows, and the code of laws' order and titles.
 */
import { describe, expect, it } from "vitest";

import { LAW_FILES, LAW_TEXTS } from "../convex/law";
import { CHARTER_TEXT } from "@/law/library";
import { frontMatterRows, keyToWords, lawList, maxPostCharacters } from "@/app/ui/drawer/laws";
import { type Block, links, parseInline, parseMarkdown, safeHref, splitFrontMatter, splitTitle, textNodes } from "@/app/ui/drawer/markdown";

const FILES: [string, string][] = [...Object.entries(LAW_TEXTS), ["CHARTER.md", CHARTER_TEXT]];

function blocksOf(text: string): Block[] {
  return parseMarkdown(splitTitle(text).body);
}

describe("the Markdown reader", () => {
  it.each(FILES)("leaves no raw markup in the text of %s", (_file, text) => {
    const nodes = textNodes(blocksOf(text));
    expect(nodes.length).toBeGreaterThan(0);
    for (const t of nodes) {
      expect(t).not.toMatch(/^\s*#{1,6}\s/);
      expect(t).not.toContain("**");
      expect(t).not.toContain("`");
    }
  });

  it.each(FILES)("finds no '#' outside code in %s, apart from inside words", (_file, text) => {
    for (const t of textNodes(blocksOf(text))) expect(t).not.toMatch(/(^|\s)#+(\s|$)/);
  });

  it.each(FILES)("strips the front matter and the title from %s", (_file, text) => {
    const { title, body } = splitTitle(text);
    expect(title).toBeTruthy();
    expect(body).not.toMatch(/^---/);
    expect(body.split("\n").some((l) => l.startsWith("# "))).toBe(false);
  });

  it("reads headings, paragraphs, bullets, nested numbered lists and code", () => {
    const tree = parseMarkdown(
      ["## Rules", "", "One line", "joined to the next.", "", "- **Bold** lead.", "- `code` and *em*", "", "1. First", "   1. Inner", "2. Second", "", "```js", "# not a heading", "```"].join("\n"),
    );
    expect(tree.map((b) => b.t)).toEqual(["heading", "paragraph", "list", "list", "code"]);
    expect(tree[1]).toEqual({ t: "paragraph", c: [{ t: "text", v: "One line joined to the next." }] });
    const bullets = tree[2] as Extract<Block, { t: "list" }>;
    expect(bullets.ordered).toBe(false);
    expect(bullets.items).toHaveLength(2);
    expect(bullets.items[0]![0]).toEqual({ t: "paragraph", c: [{ t: "strong", c: [{ t: "text", v: "Bold" }] }, { t: "text", v: " lead." }] });
    const numbered = tree[3] as Extract<Block, { t: "list" }>;
    expect(numbered.ordered).toBe(true);
    expect(numbered.items).toHaveLength(2);
    expect(numbered.items[0]![1]).toMatchObject({ t: "list", ordered: true, items: [[{ t: "paragraph", c: [{ t: "text", v: "Inner" }] }]] });
    expect(tree[4]).toEqual({ t: "code", v: "# not a heading" });
  });

  it("reads the charter's nested articles as lists inside lists", () => {
    const tree = blocksOf(CHARTER_TEXT);
    const nested = tree.some((b) => b.t === "list" && b.ordered && b.items.some((item) => item.some((x) => x.t === "list")));
    expect(nested).toBe(true);
  });

  it("keeps link targets, and makes anchors only of http(s) and relative links", () => {
    const tree = parseMarkdown("See [the repo](https://github.com/andyszy/holo), [sand](civil/sand.md), [up](../CHARTER.md \"Charter\"), [bad](javascript:alert(1)), [data](data:text/html,x) and [mail](mailto:a@b.c).");
    expect(links(tree)).toEqual([
      { href: "https://github.com/andyszy/holo", label: "the repo" },
      { href: "civil/sand.md", label: "sand" },
      { href: "../CHARTER.md", label: "up" },
      { href: null, label: "bad" },
      { href: null, label: "data" },
      { href: null, label: "mail" },
    ]);
    expect(safeHref("//evil.example/x")).toBeNull();
    expect(safeHref("HTTPS://example.com")).toBe("HTTPS://example.com");
  });

  it.each(FILES)("keeps every link in %s, with a safe target or none", (_file, text) => {
    const raw = [...text.matchAll(/(?<!!)\[[^\]]+\]\(([^)\s]+)/g)].length;
    const found = links(blocksOf(text));
    expect(found.length).toBeLessThanOrEqual(raw);
    for (const l of found) if (l.href !== null) expect(l.href).toMatch(/^(https?:\/\/|[^:]*$)/i);
  });

  it("leaves unmatched markers as text and honours escapes", () => {
    expect(parseInline("2 * 3 and a ** lone pair")).toEqual([{ t: "text", v: "2 * 3 and a ** lone pair" }]);
    expect(parseInline("\\*not em\\*")).toEqual([{ t: "text", v: "*not em*" }]);
    expect(parseInline("``a ` b``")).toEqual([{ t: "code", v: "a ` b" }]);
  });

  it("splits front matter from the body", () => {
    expect(splitFrontMatter("---\na: 1\n---\n\n# T\n")).toEqual({ frontMatter: "a: 1", body: "\n# T\n" });
    expect(splitFrontMatter("# T\n").frontMatter).toBeNull();
  });
});

describe("the numbers", () => {
  it("turns snake_case keys into plain words", () => {
    expect(keyToWords("max_post_characters")).toBe("Max post characters");
    expect(keyToWords("dues_usd_per_month")).toBe("Dues USD per month");
  });

  it("formats numbers, booleans, arrays and objects", () => {
    expect(frontMatterRows({ max_triangles: 12000, open_sign_up: false, materials: ["wet-sand", "dry-sand"], ratio: 0.3 })).toEqual([
      { key: "max_triangles", label: "Max triangles", value: "12,000" },
      { key: "open_sign_up", label: "Open sign up", value: "no" },
      { key: "materials", label: "Materials", value: "wet-sand, dry-sand" },
      { key: "ratio", label: "Ratio", value: "0.3" },
    ]);
    const [row] = frontMatterRows({ protected: [{ id: "monkeypod", center: [8, 37] }] });
    expect(row!.value).toBe("ID: monkeypod\nCenter: 8, 37");
    expect(frontMatterRows(null)).toEqual([]);
  });

  it("has a row for every key of every law file's front matter", () => {
    for (const [file, fm] of Object.entries(LAW_FILES)) {
      const rows = frontMatterRows(fm as Record<string, unknown>);
      expect(rows.map((r) => r.key), file).toEqual(Object.keys(fm));
      for (const r of rows) expect(r.value, `${file} ${r.key}`).not.toMatch(/\[object Object\]|undefined/);
    }
  });

  it("reads the longest post from the speech law, or 600", () => {
    const fm = (LAW_FILES as Record<string, Record<string, unknown>>)["civil/speech.md"];
    expect(maxPostCharacters()).toBe(typeof fm?.max_post_characters === "number" ? fm.max_post_characters : 600);
  });
});

describe("the code of laws", () => {
  it("lists the charter, then natural law, then civil law, leaving out the harness", () => {
    const list = lawList();
    expect(list[0]).toMatchObject({ file: "CHARTER.md", kind: "charter", title: "The charter", heading: "The Steward's Charter" });
    const files = list.slice(1).map((l) => l.file);
    expect(files.some((f) => f.startsWith("natural/harness/"))).toBe(false);
    const expected = Object.keys(LAW_TEXTS)
      .filter((f) => !f.startsWith("natural/harness/"))
      .sort((a, b) => Number(a.startsWith("civil/")) - Number(b.startsWith("civil/")) || a.localeCompare(b));
    expect(files).toEqual(expected);
    const kinds = list.map((l) => l.kind);
    expect(kinds.lastIndexOf("natural")).toBeLessThan(kinds.indexOf("civil"));
  });

  it("names each law by its first heading and gives it a first sentence", () => {
    for (const law of lawList().slice(1)) {
      const heading = /^# (.+)$/m.exec(LAW_TEXTS[law.file]!)?.[1];
      expect(law.title).toBe(heading);
      expect(law.summary.length).toBeGreaterThan(10);
      expect(law.summary).toMatch(/[.!?]$/);
    }
    expect(lawList()[0]!.summary).toMatch(/^The world exists for the common good/);
  });

  it("works from any set of texts", () => {
    const list = lawList({ "civil/b.md": "# B\n\nB is a rule for everyone who lives here.", "natural/a.md": "---\nx: 1\n---\n\n# A\n\nA is how things fall down here. More.", "natural/harness/h.md": "# H" }, "# C\n\nThe charter binds everyone alike here.");
    expect(list.map((l) => [l.file, l.title, l.summary])).toEqual([
      ["CHARTER.md", "The charter", "The charter binds everyone alike here."],
      ["natural/a.md", "A", "A is how things fall down here."],
      ["civil/b.md", "B", "B is a rule for everyone who lives here."],
    ]);
  });
});
