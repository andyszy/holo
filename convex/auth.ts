/**
 * Convex Auth (v2, component-based). Sessions belong to citizens: the app's
 * users table is `citizens`. The only sign-in method tonight is the one-time
 * claim code in convex/claim.ts. A passkey method can later be bound to this
 * same core and attached to an existing citizen; open sign-up is a change to
 * LAWS/civil/citizenship.md plus binding a method whose createUser appends
 * `citizen.founded`, which already enforces the law.
 */
import { setupConvexAuth } from "@convex-dev/auth/server";

import { components } from "./_generated/api";
import { LAW } from "./law";

const lifetimeSeconds = Math.round(LAW.civil.citizenship.sessionLifetimeDays * 24 * 60 * 60);

export const auth = setupConvexAuth({
  component: components.auth,
  usersTable: "citizens",
  sessionMaxLifetimeSeconds: lifetimeSeconds,
  refreshInactivityTimeoutSeconds: lifetimeSeconds,
});

export const { signOut, refreshSession, isAuthenticated } = auth;
