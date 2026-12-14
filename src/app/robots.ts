import type { MetadataRoute } from "next";

// Holo has no public name yet. Until the sovereign gives it one, search
// engines are asked to stay out of every address it is deployed at.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
