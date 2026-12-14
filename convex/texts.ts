/**
 * Texting sign-in codes (LAWS/civil/citizenship.md, "Signing in") through
 * Twilio Verify. Twilio makes the code, texts it and checks it; the world
 * never sees a code it did not type in. Every call to Twilio is in this file:
 * one send and one check, from actions only (a mutation cannot call out).
 *
 * The deployment can text once TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET and
 * TWILIO_VERIFY_SERVICE_SID are set. With HOLO_FAKE_TEXTS=1 (the dev world and
 * the browser walk only) the numbers +15555550100 to +15555550199 never reach
 * Twilio, and their code is always 000000.
 */

type Config = { keySid: string; keySecret: string; serviceSid: string };

function config(): Config | null {
  const keySid = process.env.TWILIO_API_KEY_SID;
  const keySecret = process.env.TWILIO_API_KEY_SECRET;
  const serviceSid = process.env.TWILIO_VERIFY_SERVICE_SID;
  return keySid && keySecret && serviceSid ? { keySid, keySecret, serviceSid } : null;
}

function fakeMode(): boolean {
  return process.env.HOLO_FAKE_TEXTS === "1";
}

/** Whether this deployment can text codes at all: Twilio is set up, or fake mode is on. */
export function textsOn(): boolean {
  return config() !== null || fakeMode();
}

/** In fake mode, a number from the reserved fictional block that never reaches Twilio. */
export function isFakeNumber(e164: string): boolean {
  return fakeMode() && /^\+155555501\d\d$/.test(e164);
}

export const FAKE_CODE = "000000";

/**
 * A typed phone number in E.164 form, or null. Takes a leading `+` and digits,
 * ignoring spaces, dots, dashes and brackets; a bare ten-digit number is taken
 * as North American (+1).
 */
export function normalizeNumber(typed: string): string | null {
  if (typed.length > 40) return null;
  const trimmed = typed.trim();
  const plus = trimmed.startsWith("+");
  const rest = plus ? trimmed.slice(1) : trimmed;
  if (!/^[\d\s().-]+$/.test(rest)) return null;
  const digits = rest.replace(/\D/g, "");
  if (plus) return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
  if (/^[2-9]\d{9}$/.test(digits)) return `+1${digits}`;
  if (/^1[2-9]\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

export type SendOutcome = "sent" | "BAD_NUMBER" | "SLOW_DOWN" | "TEXT_FAILED";
export type CheckOutcome = "approved" | "WRONG_CODE" | "CODE_EXPIRED" | "SLOW_DOWN" | "TEXT_FAILED";

async function twilio(cfg: Config, path: "Verifications" | "VerificationCheck", form: Record<string, string>) {
  const res = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(cfg.serviceSid)}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${cfg.keySid}:${cfg.keySecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
  let json: { status?: unknown; code?: unknown } = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    // Not JSON: judged by the HTTP status alone.
  }
  return { status: res.status, json };
}

/** Text a code to a number. Never throws for Twilio's answers; a network failure is TEXT_FAILED. */
export async function sendCode(e164: string): Promise<SendOutcome> {
  if (isFakeNumber(e164)) return "sent";
  const cfg = config();
  if (!cfg) return "TEXT_FAILED";
  try {
    const { status, json } = await twilio(cfg, "Verifications", { To: e164, Channel: "sms" });
    if (status >= 200 && status < 300) return "sent";
    // 60200: not a valid number. 60410: a country this service does not text.
    if (json.code === 60200 || json.code === 60410) return "BAD_NUMBER";
    // 60203: Twilio's own cap on codes to one number.
    if (json.code === 60203 || status === 429) return "SLOW_DOWN";
    // Twilio's own reason, for the deployment's logs. Never the number.
    console.warn(`Twilio would not text a code: HTTP ${status}, error ${String(json.code)}`);
    return "TEXT_FAILED";
  } catch {
    return "TEXT_FAILED";
  }
}

/** Check a typed code against the one Twilio texted. */
export async function checkCode(e164: string, code: string): Promise<CheckOutcome> {
  if (isFakeNumber(e164)) return code === FAKE_CODE ? "approved" : "WRONG_CODE";
  const cfg = config();
  if (!cfg) return "TEXT_FAILED";
  try {
    const { status, json } = await twilio(cfg, "VerificationCheck", { To: e164, Code: code });
    if (status >= 200 && status < 300) return json.status === "approved" ? "approved" : "WRONG_CODE";
    // An expired or already used verification is gone: Twilio answers 404 (error 20404).
    if (status === 404 || json.code === 20404) return "CODE_EXPIRED";
    // 60202: too many checks of one code.
    if (json.code === 60202 || status === 429) return "SLOW_DOWN";
    return "TEXT_FAILED";
  } catch {
    return "TEXT_FAILED";
  }
}
