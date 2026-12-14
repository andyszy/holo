/** holo.build/build/rowboat.json: a worked example's whole plan, ready to post once its position and model are set. */
import { EXAMPLES } from "../examples";

export function GET(): Response {
  return Response.json(EXAMPLES.find((e) => e.file === "rowboat.json")!.plan());
}
