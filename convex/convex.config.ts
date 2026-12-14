import auth from "@convex-dev/auth/convex.config.js";
import { defineApp } from "convex/server";

import authClaim from "./authClaim/convex.config";

const app = defineApp();

app.use(auth);
app.use(authClaim);

export default app;
