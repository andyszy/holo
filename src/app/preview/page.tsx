import type { Metadata } from "next";

import { loadNaturalLaw } from "@/law/load";
import PreviewView from "./PreviewView";

export const metadata: Metadata = { title: "Holo preview", robots: { index: false, follow: false } };

/**
 * The real world with one draft object in place and no interface, for a
 * command-line tool taking pictures of a draft for an agent:
 *   /preview?draft=<id>&view=front|side|iso|eye|canopy&t=<world time>
 * `window.__holoPreview.ready` resolves once the draft has drawn two frames.
 */
export default function Preview() {
  const law = loadNaturalLaw();
  return <PreviewView law={law} />;
}
