import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [".next/**", ".claude/**", "node_modules/**", "bench-out/**", "next-env.d.ts", "convex/_generated/**", "convex/authClaim/_generated/**", "public/vendor/**"],
  },
];

export default config;
