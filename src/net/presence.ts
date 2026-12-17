/**
 * The signed-in citizen's presence: say where you stand (`sendPosition`),
 * or leave. With no server configured ordinary movement and leave do nothing.
 * Confirmed flight leave instead rejects without a request. A refusal rejects.
 */
import { connect } from "./connection";
import { leaveOverHttp } from "./leave";

export { sendPosition } from "@/world/gameplay";

/**
 * Stop being shown as present. It goes over HTTP with keepalive (leave.ts), so
 * it still lands when it is sent as the tab closes.
 */
export async function leavePresence(): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await leaveOverHttp(conn.url, conn.auth.getAccessToken());
}

/** Unlike page unload, a flight exit must wait for a real server acknowledgement. */
export async function leavePresenceConfirmed(): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("Cannot confirm leave without a connection.");
  await leaveOverHttp(conn.url, conn.auth.getAccessToken(), fetch, { requireRequest: true });
}
