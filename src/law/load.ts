/**
 * Build-time loader for natural law. Reads the YAML front matter of each file
 * under LAWS/ and checks it. Server-only: it uses the file system, so it runs
 * while Next.js renders the page at build time. The Convex server reads the
 * same files through the module that src/law/generate.ts writes.
 */
import { readLawTexts } from "./files";
import { naturalLawFrom, parseLawFiles } from "./parse";
import type { NaturalLaw } from "./types";

export function loadNaturalLaw(): NaturalLaw {
  return naturalLawFrom(parseLawFiles(readLawTexts()));
}
