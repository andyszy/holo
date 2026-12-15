/**
 * The browser's one connection to the world's server, and the citizen's
 * session if there is one. Browser only. Returns null when no Convex URL is
 * configured, so the scene still runs as a ghost with a local clock.
 */
import { AuthClient, defaultStorage } from "@convex-dev/auth/browser";
import { ConvexClient, ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";

export interface Connection {
  client: ConvexClient;
  auth: AuthClient;
  /** The deployment's address, for requests made outside the socket (see leave.ts). */
  url: string;
  /** Resolves once a stored session (if any) has been loaded and handed to the client. */
  ready: Promise<void>;
}

let connection: Connection | null | undefined;

export function connect(): Connection | null {
  if (connection !== undefined) return connection;
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url || typeof window === "undefined") return (connection = null);
  const client = new ConvexClient(url);
  // The session is refreshed over plain HTTP, never over `client`'s socket. When
  // a stored access token has expired (they live a minute), the server refuses
  // it and `client` stops its socket until `fetchAccessToken` returns a fresh
  // one. A refresh sent on that same socket would wait for itself for ever, and
  // the citizen would come back as a visitor on a page that loads nothing.
  const http = new ConvexHttpClient(url);
  const auth = new AuthClient({
    mode: "spa",
    storage: defaultStorage(),
    storageNamespace: url,
    authApi: {
      refreshSession: (refreshToken) => http.mutation(api.auth.refreshSession, { refreshToken }),
      signOut: async (refreshToken) => {
        await http.mutation(api.auth.signOut, { refreshToken });
      },
    },
  });
  const ready = auth.init().then(() => client.setAuth(auth.fetchAccessToken));
  connection = { client, auth, url, ready };
  return connection;
}
