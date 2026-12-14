/**
 * The charter's text and each law's history, for the drawer's "Holo code of
 * laws". Written by scripts/law-library.mjs from the git record.
 */
import library from "./library.json";

export interface LawChange {
  /** The full commit hash. */
  hash: string;
  /** ISO date of the commit. */
  date: string;
  /** The commit's first line. */
  subject: string;
}

export const CHARTER_TEXT: string = library.charter;

/** Changes to a file, newest first. `file` is a path in the repository: "CHARTER.md" or "LAWS/civil/sand.md". */
export function lawHistory(file: string): LawChange[] {
  return (library.history as Record<string, LawChange[]>)[file] ?? [];
}
