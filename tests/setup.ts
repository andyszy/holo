/**
 * A fresh in-memory Convex deployment for each test, with the auth core and
 * the claim component mounted as convex/convex.config.ts mounts them.
 */
import { convexTest } from "convex-test";

import claimSchema from "../convex/authClaim/schema";
import schema from "../convex/schema";
import authSchema from "../node_modules/@convex-dev/auth/dist/component/schema.js";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts", "!../convex/authClaim/**"]);
const claimModules = import.meta.glob(["../convex/authClaim/**/*.ts"]);
const authModules = import.meta.glob(["../node_modules/@convex-dev/auth/dist/component/**/*.js"]);

export const CLAIM_SECRET = "test-claim-secret-0123456789";

export function world() {
  process.env.HOLO_CLAIM_SECRET = CLAIM_SECRET;
  process.env.CONVEX_CLOUD_URL = "https://holo-test.convex.cloud";
  const t = convexTest(schema, modules);
  t.registerComponent("auth", authSchema, authModules);
  t.registerComponent("authClaim", claimSchema, claimModules);
  return t;
}

export type World = ReturnType<typeof world>;

/** The identity Convex derives from an access token: its subject is the session id. */
export function sessionIdentity(accessToken: string): { subject: string } {
  const body = accessToken.split(".")[1] ?? "";
  const json = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
  if (typeof json.sub !== "string") throw new Error("The access token has no subject.");
  return { subject: json.sub };
}
