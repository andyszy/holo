/**
 * The signed-in citizen's presence: say where you stand (`sendPosition`, in
 * world.ts), or leave. With no server configured both do nothing. A refusal
 * from the server rejects.
 */
import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export { sendPosition } from "./world";

/** Stop being shown as present. */
export async function leavePresence(): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await conn.client.mutation(api.presence.leave, {});
}
