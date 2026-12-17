import type { MeshReview } from "../../hooks/gameplay";

/** No file, storage, credentials or action context crosses this boundary. */
export const reviewMesh: MeshReview = () => ({ problem: "No gameplay mesh reviewer is installed." });
