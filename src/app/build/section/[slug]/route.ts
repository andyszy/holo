import { originOf, quickStart } from "../../quickstart";
import { guideResponse } from "../../response";
import { sections } from "../../start";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const guide = sections(quickStart(originOf(req)));
  const part = guide.get(slug);
  if (!part) return guideResponse([...guide.keys()].join("\n") + "\n", null, 404);
  return guideResponse(part, req.headers.get("accept"));
}
