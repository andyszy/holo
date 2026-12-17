import type { HookCall } from "../hooks/plan";

/** Checked faces belong to exactly one geometry and transform. */
export function changesGeometry(call: HookCall) {
  return call.hook === "object.revise" && (call.mesh !== undefined || call.materials !== undefined ||
    call.position !== undefined || call.rotation !== undefined || call.scale !== undefined ||
    call.instances !== undefined || call.plaque !== undefined);
}
