/** holo.build/build/castle.json: the worked example's whole plan, ready to post once its position is set. */
import { castlePlan } from "../quickstart";

export function GET(): Response {
  return Response.json(castlePlan());
}
