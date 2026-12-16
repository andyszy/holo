import { originOf } from "./quickstart";
import { guideResponse } from "./response";
import { startDocument } from "./start";

export function GET(req: Request): Response {
  return guideResponse(startDocument(originOf(req)), req.headers.get("accept"));
}
