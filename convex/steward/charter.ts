/**
 * The charter as the steward's harness handles it: its SHA-256 (the guard
 * against running on any text but the one the sovereign set), and the list of
 * clauses a ruling may cite, read from the charter's own headings and
 * numbered articles so the list follows the text.
 */

/** Lower-case hex SHA-256 of the text's UTF-8 bytes (the same as `shasum -a 256` on the file). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface CharterClause {
  /** What a ruling cites: "preamble", "article-3.3", "the-stewards-office/it-refuses-rarely". */
  id: string;
  title: string;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The charter's clauses: each `##` section, each numbered article and
 * sub-article ("article-1", "article-1.2"), and each bullet that opens with a
 * bold title, under its section. Pure, so the same text always gives the same
 * list (the output schema is built from it and must stay byte-stable for the
 * prompt cache).
 */
export function charterClauses(charter: string): CharterClause[] {
  const out: CharterClause[] = [];
  const seen = new Set<string>();
  const add = (id: string, title: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({ id, title });
  };
  let section = "";
  let article = "";
  for (const line of charter.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      section = slug(heading[1]!);
      article = "";
      add(section, heading[1]!);
      continue;
    }
    const numbered = /^( *)(\d+)\.\s+\*\*(.+?)\*\*/.exec(line);
    if (numbered) {
      const depth = numbered[1]!.length;
      const title = numbered[3]!.replace(/\.$/, "");
      if (depth === 0) {
        article = numbered[2]!;
        add(`article-${article}`, title);
      } else if (article) {
        add(`article-${article}.${numbered[2]}`, title);
      }
      continue;
    }
    const bullet = /^-\s+\*\*(.+?)\*\*/.exec(line);
    if (bullet && section) add(`${section}/${slug(bullet[1]!)}`, bullet[1]!.replace(/\.$/, ""));
  }
  return out;
}
