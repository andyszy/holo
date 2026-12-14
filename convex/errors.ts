import { ConvexError } from "convex/values";

/** A change the law refuses. `code` is stable for clients and tests. */
export function refuse(code: string, message: string): never {
  throw new ConvexError({ code, message });
}
