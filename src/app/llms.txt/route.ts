/**
 * holo.build/llms.txt: where an AI agent sent to holo.build should start
 * (llmstxt.org). It points at /build, the guide.
 */
import { llmsTxt } from "../about";
import { originOf } from "../build/quickstart";

export function GET(req: Request): Response {
  return new Response(llmsTxt(originOf(req)), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
