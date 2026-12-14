/**
 * The one reader of law. Turns the YAML front matter of the files under LAWS/
 * into checked, typed values. Pure: it takes file texts, so the Next.js build
 * (src/law/load.ts) and the server's generator (src/law/generate.ts) share it.
 */
import yaml from "js-yaml";

import type { Law, LawFiles, NaturalLaw, TierName } from "./types";

const TIER_NAMES: readonly TierName[] = ["high", "medium", "low"];

/** Front matter of one law file. `file` is the path relative to LAWS/, for messages. */
export function parseFrontMatter(file: string, text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) throw new Error(`LAWS/${file} has no front matter`);
  const data = yaml.load(match[1]);
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`LAWS/${file}: front matter must be a mapping`);
  }
  return data as Record<string, unknown>;
}

/** Front matter of every file, from a map of path (relative to LAWS/) to text. */
export function parseLawFiles(texts: Record<string, string>): LawFiles {
  const out: LawFiles = {};
  for (const file of Object.keys(texts).sort()) out[file] = parseFrontMatter(file, texts[file] as string);
  return out;
}

function fileData(files: LawFiles, file: string): Record<string, unknown> {
  const data = files[file];
  if (!data) throw new Error(`LAWS/${file} is missing`);
  return data;
}

function num(data: Record<string, unknown>, key: string, file: string, positive = false): number {
  const v = data[key];
  if (typeof v !== "number" || !Number.isFinite(v) || (positive && v <= 0)) {
    throw new Error(`LAWS/${file}: "${key}" must be a${positive ? " positive" : ""} number`);
  }
  return v;
}

function fraction(data: Record<string, unknown>, key: string, file: string): number {
  const v = num(data, key, file);
  if (v < 0 || v >= 1) throw new Error(`LAWS/${file}: "${key}" must be at least 0 and below 1`);
  return v;
}

function str(data: Record<string, unknown>, key: string, file: string): string {
  const v = data[key];
  if (typeof v !== "string" || v.length === 0) throw new Error(`LAWS/${file}: "${key}" must be text`);
  return v;
}

function bool(data: Record<string, unknown>, key: string, file: string): boolean {
  const v = data[key];
  if (typeof v !== "boolean") throw new Error(`LAWS/${file}: "${key}" must be true or false`);
  return v;
}

export function naturalLawFrom(files: LawFiles): NaturalLaw {
  const t = fileData(files, "natural/time.md");
  const m = fileData(files, "natural/movement.md");
  const p = fileData(files, "natural/performance.md");

  const rawTiers = p.tiers;
  if (!Array.isArray(rawTiers)) throw new Error('LAWS/natural/performance.md: "tiers" must be a list');
  const tiers = rawTiers.map((entry: unknown, i) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const name = e.name;
    if (name !== TIER_NAMES[i]) {
      throw new Error(`LAWS/natural/performance.md: tier ${i + 1} must be "${TIER_NAMES[i]}", found "${String(name)}"`);
    }
    return { name: name as TierName, summary: str(e, "summary", "natural/performance.md") };
  });
  if (tiers.length !== TIER_NAMES.length) {
    throw new Error(`LAWS/natural/performance.md: expected tiers ${TIER_NAMES.join(", ")}`);
  }

  const mv = "natural/movement.md";
  const movement = {
    walkSpeedMetersPerSecond: num(m, "walk_speed_meters_per_second", mv, true),
    runSpeedMetersPerSecond: num(m, "run_speed_meters_per_second", mv, true),
    swimSpeedMetersPerSecond: num(m, "swim_speed_meters_per_second", mv, true),
    jumpHeightMeters: num(m, "jump_height_meters", mv),
    gravityMetersPerSecondSquared: num(m, "gravity_meters_per_second_squared", mv, true),
    eyeHeightMeters: num(m, "eye_height_meters", mv, true),
    bodyHeightMeters: num(m, "body_height_meters", mv, true),
    swimDepthMeters: num(m, "swim_depth_meters", mv, true),
    flying: bool(m, "flying", mv),
    ghostSpeedMetersPerSecond: num(m, "ghost_speed_meters_per_second", "natural/movement.md", true),
    worldRadiusMeters: num(m, "world_radius_meters", "natural/movement.md", true),
    lowestHeightMeters: num(m, "lowest_height_meters", "natural/movement.md"),
    highestHeightMeters: num(m, "highest_height_meters", "natural/movement.md"),
  };
  if (movement.runSpeedMetersPerSecond < movement.walkSpeedMetersPerSecond) {
    throw new Error("LAWS/natural/movement.md: running must be at least as fast as walking");
  }
  if (movement.eyeHeightMeters > movement.bodyHeightMeters) {
    throw new Error("LAWS/natural/movement.md: eyes must sit below the top of the head");
  }
  if (movement.highestHeightMeters <= movement.lowestHeightMeters) {
    throw new Error("LAWS/natural/movement.md: highest height must be above lowest height");
  }

  return {
    time: { dayLengthSeconds: num(t, "day_length_seconds", "natural/time.md", true) },
    movement,
    performance: {
      targetFramesPerSecond: num(p, "target_frames_per_second", "natural/performance.md", true),
      referenceMachine: str(p, "reference_machine", "natural/performance.md"),
      tiers,
    },
  };
}

export function lawFrom(files: LawFiles): Law {
  const pr = fileData(files, "natural/presence.md");
  const c = fileData(files, "civil/citizenship.md");
  const mo = fileData(files, "civil/money.md");

  const presence = {
    speedTolerance: num(pr, "speed_tolerance", "natural/presence.md", true),
    presenceTimeoutSeconds: num(pr, "presence_timeout_seconds", "natural/presence.md", true),
  };
  if (presence.speedTolerance < 1) throw new Error('LAWS/natural/presence.md: "speed_tolerance" must be at least 1');

  const citizenship = {
    openSignUp: bool(c, "open_sign_up", "civil/citizenship.md"),
    foundingCitizenName: str(c, "founding_citizen_name", "civil/citizenship.md"),
    namePattern: str(c, "name_pattern", "civil/citizenship.md"),
    sessionLifetimeDays: num(c, "session_lifetime_days", "civil/citizenship.md", true),
  };
  if (!new RegExp(citizenship.namePattern).test(citizenship.foundingCitizenName)) {
    throw new Error("LAWS/civil/citizenship.md: the founding citizen's name must match the name pattern");
  }

  return {
    natural: { ...naturalLawFrom(files), presence },
    civil: {
      citizenship,
      money: {
        duesUsdPerMonth: num(mo, "dues_usd_per_month", "civil/money.md", true),
        tokenSurcharge: num(mo, "token_surcharge", "civil/money.md"),
        reserveShare: fraction(mo, "reserve_share", "civil/money.md"),
      },
    },
  };
}
