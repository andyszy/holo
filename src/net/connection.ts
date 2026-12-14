/**
 * The browser's one connection to the world's server, and the citizen's
 * session if there is one. Browser only. Returns null when no Convex URL is
 * configured, so the scene still runs as a ghost with a local clock.
 */
import { AuthClient, defaultStorage } from "@convex-dev/auth/browser";
import { ConvexClient } from "convex/browser";

import { api } from "../../convex/_generated/api";

export interface Connection {
  client: ConvexClient;
  auth: AuthClient;
  /** Resolves once a stored session (if any) has been loaded and handed to the client. */
  ready: Promise<void>;
}

let connection: Connection | null | undefined;

export function connect(): Connection | null {
  if (connection !== undefined) return connection;
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url || typeof window === "undefined") return (connection = null);
  const client = new ConvexClient(url);
  const auth = new AuthClient({
    mode: "spa",
    storage: defaultStorage(),
    storageNamespace: url,
    authApi: {
      refreshSession: (refreshToken) => client.mutation(api.auth.refreshSession, { refreshToken }),
      signOut: async (refreshToken) => {
        await client.mutation(api.auth.signOut, { refreshToken });
      },
    },
  });
  const ready = auth.init().then(() => client.setAuth(auth.fetchAccessToken));
  connection = { client, auth, ready };
  return connection;
}
