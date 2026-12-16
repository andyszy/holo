import { markdownToHtml } from "./html";

export function negotiate(accept: string | null): string {
  const types = accept?.toLowerCase().split(",").map((type) => type.split(";", 1)[0]!.trim());
  if (types?.includes("text/markdown")) return "text/markdown";
  if (types?.includes("text/html")) return "text/html";
  return "text/plain";
}

export function guideResponse(markdown: string, accept: string | null, status = 200): Response {
  const type = negotiate(accept);
  return new Response(type === "text/html" ? markdownToHtml(markdown) : markdown, {
    status,
    headers: { "content-type": `${type}; charset=utf-8`, vary: "Accept" },
  });
}
