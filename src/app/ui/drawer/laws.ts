/**
 * The Holo code of laws as the drawer lists it: the charter first, then every
 * law file (natural law, then civil), each with its title, first sentence,
 * body, numbers and history. The harness files under natural/harness/ are the
 * agents' manual, not law a citizen reads, so they are left out.
 */
import { LAW_FILES, LAW_TEXTS } from "../../../../convex/law";
import { CHARTER_TEXT, type LawChange, lawHistory } from "@/law/library";

import { type Block, firstSentence, parseMarkdown, splitTitle } from "./markdown";

export const CHARTER = "CHARTER.md";

export interface LawEntry {
  /** "CHARTER.md", or a path under LAWS/ such as "civil/sand.md". */
  file: string;
  kind: "charter" | "natural" | "civil";
  /** How the list and the navigation name it. */
  title: string;
  /** The page's heading: the file's own first `# ` heading. */
  heading: string;
  summary: string;
  /** The text without its front matter or first heading. */
  body: string;
}

function entry(file: string, text: string, kind: LawEntry["kind"]): LawEntry {
  const { title, body } = splitTitle(text);
  const heading = title ?? file;
  return { file, kind, title: kind === "charter" ? "The charter" : heading, heading, summary: firstSentence(parseMarkdown(body)), body };
}

/** The list, in order: the charter, natural law, civil law, each group by file name. */
export function lawList(texts: Record<string, string> = LAW_TEXTS, charter: string = CHARTER_TEXT): LawEntry[] {
  const files = Object.keys(texts)
    .filter((f) => !f.startsWith("natural/harness/") && (f.startsWith("natural/") || f.startsWith("civil/")))
    .sort((a, b) => {
      const group = (f: string) => (f.startsWith("natural/") ? 0 : 1);
      return group(a) - group(b) || a.localeCompare(b);
    });
  return [entry(CHARTER, charter, "charter"), ...files.map((f) => entry(f, texts[f]!, f.startsWith("natural/") ? "natural" : "civil"))];
}

let cached: LawEntry[] | null = null;
/** The list from the law in this build, worked out once. */
export function laws(): LawEntry[] {
  return (cached ??= lawList());
}

export function findLaw(file: string): LawEntry | null {
  return laws().find((l) => l.file === file) ?? null;
}

const parsedBodies = new Map<string, Block[]>();
export function lawBlocks(law: LawEntry): Block[] {
  let blocks = parsedBodies.get(law.file);
  if (!blocks) parsedBodies.set(law.file, (blocks = parseMarkdown(law.body)));
  return blocks;
}

/** The repository path the history is kept under. */
export function repoPath(file: string): string {
  return file === CHARTER ? CHARTER : `LAWS/${file}`;
}

export function historyOf(file: string): LawChange[] {
  return lawHistory(repoPath(file));
}

const WORDS: Record<string, string> = { usd: "USD", mb: "MB", id: "ID" };

/** "max_post_characters" → "Max post characters". */
export function keyToWords(key: string): string {
  const words = key
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase());
  const first = words[0] ?? "";
  words[0] = first === first.toUpperCase() ? first : first.charAt(0).toUpperCase() + first.slice(1);
  return words.join(" ");
}

function formatScalar(v: unknown): string {
  if (typeof v === "number") return v.toLocaleString("en-US", { maximumFractionDigits: 6 });
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v === null || v === undefined) return "none";
  return String(v);
}

/** A front-matter value as plain text. Arrays join with commas; an object is one "Key: value" per line. */
export function formatValue(v: unknown): string {
  if (Array.isArray(v)) {
    if (v.some((x) => x !== null && typeof x === "object" && !Array.isArray(x))) return v.map(formatValue).join("\n\n");
    return v.map(formatValue).join(", ");
  }
  if (v !== null && typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${keyToWords(k)}: ${formatValue(x)}`)
      .join("\n");
  }
  return formatScalar(v);
}

export interface NumberRow {
  key: string;
  label: string;
  value: string;
}

/** The front matter as table rows, in the file's own order. */
export function frontMatterRows(frontMatter: Record<string, unknown> | null | undefined): NumberRow[] {
  if (!frontMatter) return [];
  return Object.entries(frontMatter).map(([key, v]) => ({ key, label: keyToWords(key), value: formatValue(v) }));
}

/** The parsed front matter of a law file, or null (the charter has none). */
export function frontMatterOf(file: string): Record<string, unknown> | null {
  return (LAW_FILES as Record<string, Record<string, unknown> | undefined>)[file] ?? null;
}

/** The longest petition the law of petitions allows. */
export function maxPetitionCharacters(): number {
  const n = frontMatterOf("civil/petitions.md")?.max_petition_characters;
  return typeof n === "number" && n > 0 ? n : 1000;
}

/** The longest post the speech law allows. 600 until the speech law is in the generated law. */
export function maxPostCharacters(): number {
  const n = frontMatterOf("civil/speech.md")?.max_post_characters;
  return typeof n === "number" && n > 0 ? n : 600;
}
