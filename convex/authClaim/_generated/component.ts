/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    codes: {
      lookup: FunctionReference<
        "query",
        "internal",
        { hash: string },
        {
          forUser: string | null;
          state: "open" | "used" | "revoked" | "unknown";
        },
        Name
      >;
      record: FunctionReference<
        "mutation",
        "internal",
        { forUser?: string; hash: string },
        null,
        Name
      >;
      redeem: FunctionReference<
        "mutation",
        "internal",
        { hash: string; userId: string },
        null,
        Name
      >;
      status: FunctionReference<
        "query",
        "internal",
        { hash: string },
        "open" | "used" | "revoked" | "unknown",
        Name
      >;
    };
  };
