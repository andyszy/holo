/** HTTP routes. Stripe's webhook is the only one: it is how money is recorded. */
import { httpRouter } from "convex/server";

import { stripeWebhook } from "./payments";

const http = httpRouter();

http.route({ path: "/stripe/webhook", method: "POST", handler: stripeWebhook });

export default http;
