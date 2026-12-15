/**
 * The signed-in citizen's presence: say where you stand (`sendPosition`, in
 * world.ts), or leave. With no server configured both do nothing. A refusal
 * from the server rejects.
 */
import { connect } from "./connection";
import { leaveOverHttp } from "./leave";

export { sendPosition } from "./world";

/**
 * Stop being shown as present. It goes over HTTP with keepalive (leave.ts), so
 * it still lands when it is sent as the tab closes.
 */
export async function leavePresence(): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await leaveOverHttp(conn.url, conn.auth.getAccessToken());
}
