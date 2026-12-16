import { originOf, quickStart } from "../quickstart";
import { guideResponse } from "../response";

export function GET(req: Request): Response {
  return guideResponse(quickStart(originOf(req)), req.headers.get("accept"));
}
