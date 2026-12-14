/**
 * The claim-code sign-in method's own storage, walled off from the app like
 * Convex Auth's built-in methods: the hashes of one-time claim codes. Sessions
 * minted by a claim record this component as the one that authenticated them.
 */
import { defineComponent } from "convex/server";

const component = defineComponent("authClaim");

export default component;
