/** Reads the server's source for the static charter tests. Generated code is left out. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const CONVEX_DIR = path.join(process.cwd(), "convex");

export const VISITOR_VISIBILITY_RULE = "A visitor who has entered the world appears to others under a fresh random anonymous visitor name and avatar, distinct from citizens.";

/** Only an affirmative change to the operative presence law opens the visitor-avatar doors. */
export function visitorAvatarsInLaw(law = readFileSync(path.join(process.cwd(), "LAWS/natural/presence.md"), "utf8")): boolean {
  return law.includes(VISITOR_VISIBILITY_RULE) &&
    !law.includes("A visitor is seen by no one.") &&
    !law.includes("No one can see who they are or where they stand.");
}

export interface SourceFile {
  /** Path relative to convex/, with forward slashes. */
  file: string;
  /** Source with comments removed, so prose cannot hide or fake a match. */
  code: string;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

export function serverSources(): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "_generated") walk(full);
      } else if (/\.(ts|js|mjs|cjs)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const file = path.relative(CONVEX_DIR, full).split(path.sep).join("/");
        out.push({ file, code: stripComments(readFileSync(full, "utf8")) });
      }
    }
  };
  walk(CONVEX_DIR);
  return out;
}

/** Every `db.insert("table"` / `db.patch("table"` style call in the source, with its file. */
export function tableCalls(method: "insert" | "patch" | "replace" | "delete") {
  const hits: { file: string; table: string | null }[] = [];
  for (const { file, code } of serverSources()) {
    const re = new RegExp(`\\bdb\\s*\\.\\s*${method}\\(\\s*([^,)]*)`, "g");
    for (const m of code.matchAll(re)) {
      const arg = (m[1] ?? "").trim();
      const lit = /^["'`]([A-Za-z_]+)["'`]$/.exec(arg);
      hits.push({ file, table: lit ? (lit[1] as string) : null });
    }
  }
  return hits;
}
