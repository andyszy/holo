import type { MeshReview } from "../../hooks/gameplay";
import { checkFaces } from "../../hooks/walkable";
import { groundHeight } from "../../hooks/terrain";
import { surfacePlan } from "./surfacePlan";

/** No file, storage, credentials or action context crosses this boundary. */
export const reviewMesh: MeshReview = input => {
  if (input.feature.kind !== "walkable") return { problem: "Unknown mesh feature." };
  const problem = checkFaces(input, groundHeight);
  return problem ? { problem } : { rgb: surfacePlan(input) };
};
