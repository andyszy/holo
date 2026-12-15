/**
 * The citizen's leave, sent so it survives the page closing. A mutation on the
 * client's socket dies with the page, so the leave goes over plain HTTP with
 * keepalive, which the browser finishes after the tab is gone. The session's
 * access token rides in the Authorization header, never in the URL.
 *
 * The request starts before this returns: a pagehide handler gets no later turn.
 */
import { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";

export async function leaveOverHttp(url: string, token: string | null, fetchImpl: typeof fetch = fetch): Promise<void> {
  // HARDEN LATER: the access token lives a minute and the socket client renews
  // it ahead of time, so the cached one is nearly always good. When it has run
  // out the leave is refused, and the row goes quiet after the law's timeout.
  if (!token) return;
  const http = new ConvexHttpClient(url, {
    auth: token,
    logger: false,
    fetch: (input, init) => fetchImpl(input, { ...init, keepalive: true }),
  });
  await http.mutation(api.presence.leave, {}, { skipQueue: true });
}
