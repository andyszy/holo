/**
 * holo.build/build: what an outside agent reads first. Markdown, so a person
 * who opens it can read it too.
 */
import { originOf, quickStart } from "./quickstart";

export function GET(req: Request): Response {
  return new Response(quickStart(originOf(req)), { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
