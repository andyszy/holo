/** Reads every Markdown file under LAWS/ from disk. Node only (build time and scripts). */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export function readLawTexts(root = path.join(process.cwd(), "LAWS")): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) out[path.relative(root, full).split(path.sep).join("/")] = readFileSync(full, "utf8");
    }
  };
  walk(root);
  return out;
}
