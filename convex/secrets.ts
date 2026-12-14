/**
 * Keyed hashes of secrets (claim codes, agent keys) under the deployment's
 * HOLO_CLAIM_SECRET, so neither the database nor the secret alone can redeem one.
 */
export async function keyedHash(purpose: string, value: string): Promise<string | null> {
  const secret = process.env.HOLO_CLAIM_SECRET;
  if (!secret || secret.length < 16) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${purpose}:${value}`));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** A random secret with a readable prefix, e.g. "holo_ak_...": 160 bits. */
export function randomSecret(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return prefix + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}
