import type { MeshReview } from "../../hooks/gameplay";
import { checkFaces } from "../../hooks/walkable";
import { groundHeight } from "../../hooks/terrain";
import { surfacePlan } from "./surfacePlan";
import { checkDeck, portalKind } from "../../hooks/portals";

/** No file, storage, credentials or action context crosses this boundary. */
export const reviewMesh: MeshReview = input => {
  const portal = portalKind(input.feature.kind);
  if (input.feature.kind !== "walkable" && !portal) return { problem: "Unknown mesh feature." };
  const problem = checkFaces(input, groundHeight) ?? (portal ? checkDeck(input) : undefined);
  return problem ? { problem } : { rgb: surfacePlan(input) };
};
