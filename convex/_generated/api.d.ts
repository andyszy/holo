/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as citizens from "../citizens.js";
import type * as claim from "../claim.js";
import type * as clock from "../clock.js";
import type * as errors from "../errors.js";
import type * as functions from "../functions.js";
import type * as http from "../http.js";
import type * as kinds from "../kinds.js";
import type * as law from "../law.js";
import type * as ledger from "../ledger.js";
import type * as ledgerKinds from "../ledgerKinds.js";
import type * as log from "../log.js";
import type * as model from "../model.js";
import type * as payments from "../payments.js";
import type * as presence from "../presence.js";
import type * as stripe from "../stripe.js";
import type * as tokens from "../tokens.js";
import type * as world from "../world.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  citizens: typeof citizens;
  claim: typeof claim;
  clock: typeof clock;
  errors: typeof errors;
  functions: typeof functions;
  http: typeof http;
  kinds: typeof kinds;
  law: typeof law;
  ledger: typeof ledger;
  ledgerKinds: typeof ledgerKinds;
  log: typeof log;
  model: typeof model;
  payments: typeof payments;
  presence: typeof presence;
  stripe: typeof stripe;
  tokens: typeof tokens;
  world: typeof world;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authClaim: import("../authClaim/_generated/component.js").ComponentApi<"authClaim">;
};
