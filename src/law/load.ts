/**
 * Build-time loader for natural law. Reads the YAML front matter of each file
 * under LAWS/natural/ and checks it. Server-only: it uses the file system, so it
 * runs while Next.js renders the page at build time.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

import type { NaturalLaw, TierName } from "./types";

const LAW_DIR = path.join(process.cwd(), "LAWS", "natural");
const TIER_NAMES: readonly TierName[] = ["high", "medium", "low"];

function frontMatter(file: string): Record<string, unknown> {
  const text = readFileSync(path.join(LAW_DIR, file), "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) throw new Error(`LAWS/natural/${file} has no front matter`);
  const data = yaml.load(match[1]);
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`LAWS/natural/${file}: front matter must be a mapping`);
  }
  return data as Record<string, unknown>;
}

function num(data: Record<string, unknown>, key: string, file: string, positive = false): number {
  const v = data[key];
  if (typeof v !== "number" || !Number.isFinite(v) || (positive && v <= 0)) {
    throw new Error(`LAWS/natural/${file}: "${key}" must be a${positive ? " positive" : ""} number`);
  }
  return v;
}

function str(data: Record<string, unknown>, key: string, file: string): string {
  const v = data[key];
  if (typeof v !== "string" || v.length === 0) {
    throw new Error(`LAWS/natural/${file}: "${key}" must be text`);
  }
  return v;
}

export function loadNaturalLaw(): NaturalLaw {
  const t = frontMatter("time.md");
  const m = frontMatter("movement.md");
  const p = frontMatter("performance.md");

  const rawTiers = p.tiers;
  if (!Array.isArray(rawTiers)) throw new Error('LAWS/natural/performance.md: "tiers" must be a list');
  const tiers = rawTiers.map((entry: unknown, i) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const name = e.name;
    if (name !== TIER_NAMES[i]) {
      throw new Error(`LAWS/natural/performance.md: tier ${i + 1} must be "${TIER_NAMES[i]}", found "${String(name)}"`);
    }
    return { name: name as TierName, summary: str(e, "summary", "performance.md") };
  });
  if (tiers.length !== TIER_NAMES.length) {
    throw new Error(`LAWS/natural/performance.md: expected tiers ${TIER_NAMES.join(", ")}`);
  }

  const movement = {
    ghostSpeedMetersPerSecond: num(m, "ghost_speed_meters_per_second", "movement.md", true),
    worldRadiusMeters: num(m, "world_radius_meters", "movement.md", true),
    lowestHeightMeters: num(m, "lowest_height_meters", "movement.md"),
    highestHeightMeters: num(m, "highest_height_meters", "movement.md"),
  };
  if (movement.highestHeightMeters <= movement.lowestHeightMeters) {
    throw new Error("LAWS/natural/movement.md: highest height must be above lowest height");
  }

  return {
    time: { dayLengthSeconds: num(t, "day_length_seconds", "time.md", true) },
    movement,
    performance: {
      targetFramesPerSecond: num(p, "target_frames_per_second", "performance.md", true),
      referenceMachine: str(p, "reference_machine", "performance.md"),
      tiers,
    },
  };
}
