import { originOf } from "../build/quickstart";
import { guideResponse } from "../build/response";
import { startDocument } from "../build/start";

export function GET(req: Request): Response {
  return guideResponse(startDocument(originOf(req)), "text/markdown");
}
