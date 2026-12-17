/**
 * The one reader of law. Turns the YAML front matter of the files under LAWS/
 * into checked, typed values. Pure: it takes file texts, so the Next.js build
 * (src/law/load.ts) and the server's generator (src/law/generate.ts) share it.
 */
import yaml from "js-yaml";

import { tryTokenSplit } from "./money";
import type { AgentsLaw, BillsLaw, BuildingLaw, Law, LawFiles, MoneyLaw, NaturalLaw, PetitionsLaw, ProtectedThing, SandLaw, SpeechLaw, StewardLaw, TierName } from "./types";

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
    boardingReachMeters: num(m, "boarding_reach_meters", mv, true),
    walkSpeedMetersPerSecond: num(m, "walk_speed_meters_per_second", mv, true),
    runSpeedMetersPerSecond: num(m, "run_speed_meters_per_second", mv, true),
    swimSpeedMetersPerSecond: num(m, "swim_speed_meters_per_second", mv, true),
    jumpHeightMeters: num(m, "jump_height_meters", mv),
    gravityMetersPerSecondSquared: num(m, "gravity_meters_per_second_squared", mv, true),
    eyeHeightMeters: num(m, "eye_height_meters", mv, true),
    bodyHeightMeters: num(m, "body_height_meters", mv, true),
    swimDepthMeters: num(m, "swim_depth_meters", mv, true),
    flying: bool(m, "flying", mv),
    worldRadiusMeters: num(m, "world_radius_meters", mv, true),
    deepestDiveMeters: num(m, "deepest_dive_meters", mv, true),
    highestReachMeters: num(m, "highest_reach_meters", mv, true),
  };
  if (movement.runSpeedMetersPerSecond < movement.walkSpeedMetersPerSecond) {
    throw new Error("LAWS/natural/movement.md: running must be at least as fast as walking");
  }
  if (movement.eyeHeightMeters > movement.bodyHeightMeters) {
    throw new Error("LAWS/natural/movement.md: eyes must sit below the top of the head");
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
    visitorSeenSeconds: num(pr, "visitor_seen_seconds", "natural/presence.md", true),
    visitorReportSeconds: num(pr, "visitor_report_seconds", "natural/presence.md", true),
  };
  if (presence.speedTolerance < 1) throw new Error('LAWS/natural/presence.md: "speed_tolerance" must be at least 1');

  const citizenship = {
    openSignUp: bool(c, "open_sign_up", "civil/citizenship.md"),
    welcomeGiftUsd: num(c, "welcome_gift_usd", "civil/citizenship.md", true),
    welcomeGifts: num(c, "welcome_gifts", "civil/citizenship.md", true),
    foundingCitizenName: str(c, "founding_citizen_name", "civil/citizenship.md"),
    namePattern: str(c, "name_pattern", "civil/citizenship.md"),
    sessionLifetimeDays: num(c, "session_lifetime_days", "civil/citizenship.md", true),
    waitlistMax: num(c, "waitlist_max", "civil/citizenship.md", true),
    invitesPerPaidCitizen: num(c, "invites_per_paid_citizen", "civil/citizenship.md"),
    inviteLifetimeDays: num(c, "invite_lifetime_days", "civil/citizenship.md", true),
    inviteCodeMaxUses: num(c, "invite_code_max_uses", "civil/citizenship.md", true),
    inviteGiftUsd: num(c, "invite_gift_usd", "civil/citizenship.md"),
    inviteGiftMaxUsd: num(c, "invite_gift_max_usd", "civil/citizenship.md"),
    signInCodesPerNumberPerHour: num(c, "sign_in_codes_per_number_per_hour", "civil/citizenship.md", true),
    joinTextsPerHour: num(c, "join_texts_per_hour", "civil/citizenship.md", true),
    reservedNames: c.reserved_names as string[],
  };
  if (!new RegExp(citizenship.namePattern).test(citizenship.foundingCitizenName)) {
    throw new Error("LAWS/civil/citizenship.md: the founding citizen's name must match the name pattern");
  }
  if (!Number.isInteger(citizenship.invitesPerPaidCitizen) || citizenship.invitesPerPaidCitizen < 0) {
    throw new Error('LAWS/civil/citizenship.md: "invites_per_paid_citizen" must be a whole number, zero or more');
  }
  if (!Number.isSafeInteger(citizenship.welcomeGiftUsd) || citizenship.welcomeGiftUsd > 1000) {
    throw new Error('LAWS/civil/citizenship.md: "welcome_gift_usd" must be a whole number of dollars from 1 to 1,000');
  }
  if (!Number.isSafeInteger(citizenship.welcomeGifts)) {
    throw new Error('LAWS/civil/citizenship.md: "welcome_gifts" must be a whole number');
  }
  if (!Number.isSafeInteger(citizenship.joinTextsPerHour)) {
    throw new Error('LAWS/civil/citizenship.md: "join_texts_per_hour" must be a whole number');
  }
  if (!Number.isSafeInteger(citizenship.inviteGiftUsd) || citizenship.inviteGiftUsd < 0 || citizenship.inviteGiftUsd > 1000) {
    throw new Error('LAWS/civil/citizenship.md: "invite_gift_usd" must be a whole number of dollars from 0 to 1,000');
  }
  if (!Number.isSafeInteger(citizenship.inviteGiftMaxUsd) || citizenship.inviteGiftMaxUsd < 1 || citizenship.inviteGiftMaxUsd > 1000) {
    throw new Error('LAWS/civil/citizenship.md: "invite_gift_max_usd" must be a whole number of dollars from 1 to 1,000');
  }
  if (!Number.isInteger(citizenship.inviteCodeMaxUses)) {
    throw new Error('LAWS/civil/citizenship.md: "invite_code_max_uses" must be a whole number');
  }
  if (!Number.isInteger(citizenship.signInCodesPerNumberPerHour)) {
    throw new Error('LAWS/civil/citizenship.md: "sign_in_codes_per_number_per_hour" must be a whole number');
  }
  if (!Array.isArray(c.reserved_names) || !c.reserved_names.every((n) => typeof n === "string" && n.length > 0)) {
    throw new Error('LAWS/civil/citizenship.md: "reserved_names" must be a list of names');
  }
  if (citizenship.reservedNames.includes(citizenship.foundingCitizenName)) {
    throw new Error("LAWS/civil/citizenship.md: the founding citizen's name cannot be reserved");
  }

  const b = fileData(files, "natural/building.md");
  const bf = "natural/building.md";
  const building: BuildingLaw = {
    maxWalkableFaces: num(b, "max_walkable_faces", bf, true),
    maxWalkableGrade: num(b, "max_walkable_grade", bf, true),
    boardingHeightMeters: num(b, "boarding_height_meters", bf, true),
    maxTrianglesPerObject: num(b, "max_triangles_per_object", bf, true),
    maxMeshBytes: num(b, "max_mesh_bytes", bf, true),
    maxInstancesPerObject: num(b, "max_instances_per_object", bf, true),
    maxRenderedTrianglesPerBuild: num(b, "max_rendered_triangles_per_build", bf, true),
    maxObjectSizeMeters: num(b, "max_object_size_meters", bf, true),
    maxMaterialsPerObject: num(b, "max_materials_per_object", bf, true),
    maxRecipeSourceBytes: num(b, "max_recipe_source_bytes", bf, true),
    maxMaterialNodes: num(b, "max_material_nodes", bf, true),
    maxMaterialGraphBytes: num(b, "max_material_graph_bytes", bf, true),
    maxDisplacementFraction: fraction(b, "max_displacement_fraction", bf),
    sandboxTimeMs: num(b, "sandbox_time_ms", bf, true),
    sandboxMemoryMb: num(b, "sandbox_memory_mb", bf, true),
    maxObjectsPerPlan: num(b, "max_objects_per_plan", bf, true),
    maxCallsPerPlan: num(b, "max_calls_per_plan", bf, true),
    lowestBaseMeters: num(b, "lowest_base_meters", bf),
    highestTopMeters: num(b, "highest_top_meters", bf, true),
    draftLifetimeMinutes: num(b, "draft_lifetime_minutes", bf, true),
    maxSiteRadiusMeters: num(b, "max_site_radius_meters", bf, true),
    maxSiteMinutes: num(b, "max_site_minutes", bf, true),
    maxSiteTitleCharacters: num(b, "max_site_title_characters", bf, true),
    maxPlaqueCharacters: num(b, "max_plaque_characters", bf, true),
    plaqueCharacters: str(b, "plaque_characters", bf),
    maxAgentKeysPerCitizen: num(b, "max_agent_keys_per_citizen", bf, true),
    maxRecipesPerPlan: num(b, "max_recipes_per_plan", bf, true),
    planSandboxTimeMs: num(b, "plan_sandbox_time_ms", bf, true),
    maxPlanPayloadBytes: num(b, "max_plan_payload_bytes", bf, true),
    plaqueMarginMeters: num(b, "plaque_margin_meters", bf, true),
    checksPerMinute: num(b, "checks_per_minute", bf, true),
    commitsPerHour: num(b, "commits_per_hour", bf, true),
    requestLockSeconds: num(b, "request_lock_seconds", bf, true),
    maxObjectsPerCitizenPerDay: num(b, "max_objects_per_citizen_per_day", bf, true),
    maxLiveSites: num(b, "max_live_sites", bf, true),
  };
  new RegExp(building.plaqueCharacters);

  const pf = "civil/protected.md";
  const rawProtected = fileData(files, pf).protected;
  if (!Array.isArray(rawProtected)) throw new Error(`LAWS/${pf}: "protected" must be a list`);
  const protectedThings: ProtectedThing[] = rawProtected.map((entry: unknown) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const center = e.center;
    if (!Array.isArray(center) || center.length !== 2 || !center.every((n) => typeof n === "number" && Number.isFinite(n))) {
      throw new Error(`LAWS/${pf}: "center" must be [x, z]`);
    }
    return {
      id: str(e, "id", pf),
      title: str(e, "title", pf),
      center: center as [number, number],
      keepClearMeters: num(e, "keep_clear_meters", pf, true),
      keeper: str(e, "keeper", pf),
      plaque: str(e, "plaque", pf),
    };
  });

  const sf = "civil/sand.md";
  const sd = fileData(files, sf);
  if (!Array.isArray(sd.materials) || !sd.materials.every((m) => typeof m === "string")) throw new Error(`LAWS/${sf}: "materials" must be a list of names`);
  const sand: SandLaw = {
    materials: sd.materials as string[],
    maxAcrossMeters: num(sd, "max_across_meters", sf, true),
    maxHeightMeters: num(sd, "max_height_meters", sf, true),
    maxTriangles: num(sd, "max_triangles", sf, true),
    maxObjectsPerBuild: num(sd, "max_objects_per_build", sf, true),
    waterlineMeters: num(sd, "waterline_meters", sf),
    beachHighestMeters: num(sd, "beach_highest_meters", sf, true),
    lifetimeHours: num(sd, "lifetime_hours", sf, true),
    maxSandBuilds: num(sd, "max_sand_builds", sf, true),
    visitorKeyMinutes: num(sd, "visitor_key_minutes", sf, true),
    visitorKeysPerMinute: num(sd, "visitor_keys_per_minute", sf, true),
    maxRecipesPerBuild: num(sd, "max_recipes_per_build", sf, true),
    restToleranceMeters: num(sd, "rest_tolerance_meters", sf, true),
    visitorChecksPerMinute: num(sd, "visitor_checks_per_minute", sf, true),
    visitorCommitsPerHour: num(sd, "visitor_commits_per_hour", sf, true),
    maxVisitorSites: num(sd, "max_visitor_sites", sf, true),
    visitorSiteMinutes: num(sd, "visitor_site_minutes", sf, true),
    needsCitizenship: str(sd, "needs_citizenship", sf),
  };

  const spf = "civil/speech.md";
  const sp = fileData(files, spf);
  if (!Array.isArray(sp.channels) || sp.channels.length === 0 || !sp.channels.every((c) => typeof c === "string" && /^[a-z][a-z0-9-]*$/.test(c))) {
    throw new Error(`LAWS/${spf}: "channels" must be a list of lowercase channel names`);
  }
  const speech: SpeechLaw = {
    channels: sp.channels as string[],
    maxPostCharacters: num(sp, "max_post_characters", spf, true),
    postsPerMinute: num(sp, "posts_per_minute", spf, true),
    postsShown: num(sp, "posts_shown", spf, true),
  };

  const af = "civil/agents.md";
  const ag = fileData(files, af);
  const agents: AgentsLaw = {
    maxModelNameCharacters: num(ag, "max_model_name_characters", af, true),
    checkBeforeCommit: bool(ag, "check_before_commit", af),
    maxWaitingChecksPerCitizen: num(ag, "max_waiting_checks_per_citizen", af, true),
    waitingCheckLifetimeHours: num(ag, "waiting_check_lifetime_hours", af, true),
    seenAtWorkSeconds: num(ag, "seen_at_work_seconds", af, true),
    maxAgentNameCharacters: num(ag, "max_agent_name_characters", af, true),
  };
  if (!Number.isInteger(agents.maxWaitingChecksPerCitizen)) throw new Error(`LAWS/${af}: "max_waiting_checks_per_citizen" must be a whole number`);

  const pef = "civil/petitions.md";
  const pe = fileData(files, pef);
  const petitions: PetitionsLaw = {
    maxPetitionCharacters: num(pe, "max_petition_characters", pef, true),
    petitionsPerCitizenPerDay: num(pe, "petitions_per_citizen_per_day", pef, true),
  };
  if (!Number.isInteger(petitions.maxPetitionCharacters) || !Number.isInteger(petitions.petitionsPerCitizenPerDay)) {
    throw new Error(`LAWS/${pef}: "max_petition_characters" and "petitions_per_citizen_per_day" must be whole numbers`);
  }

  const stf = "civil/steward.md";
  const st = fileData(files, stf);
  const steward: StewardLaw = {
    stewardBudgetUsdPerMonth: num(st, "steward_budget_usd_per_month", stf),
    stewardMessagesPerCitizenPerDay: num(st, "steward_messages_per_citizen_per_day", stf),
    maxStewardMessageCharacters: num(st, "max_steward_message_characters", stf, true),
  };
  if (steward.stewardBudgetUsdPerMonth < 0) throw new Error(`LAWS/${stf}: "steward_budget_usd_per_month" cannot be below zero`);
  if (!Number.isInteger(steward.stewardMessagesPerCitizenPerDay) || steward.stewardMessagesPerCitizenPerDay < 0) {
    throw new Error(`LAWS/${stf}: "steward_messages_per_citizen_per_day" must be a whole number, zero or more`);
  }
  if (!Number.isInteger(steward.maxStewardMessageCharacters)) {
    throw new Error(`LAWS/${stf}: "max_steward_message_characters" must be a whole number`);
  }

  const bif = "civil/bills.md";
  const bi = fileData(files, bif);
  const bills: BillsLaw = {
    reviewReserveUsd: num(bi, "review_reserve_usd", bif, true),
    maxBillChangedLines: num(bi, "max_bill_changed_lines", bif, true),
  };
  if (!Number.isInteger(bills.maxBillChangedLines)) throw new Error(`LAWS/${bif}: "max_bill_changed_lines" must be a whole number`);

  return {
    natural: { ...naturalLawFrom(files), presence, building },
    civil: {
      citizenship,
      money: moneyLawFrom(mo),
      protected: protectedThings,
      sand,
      speech,
      agents,
      petitions,
      steward,
      bills,
    },
  };
}

/**
 * Money law. Refuses numbers that would sell tokens below cost: a negative
 * surcharge, or a reserve share so large that the surcharge left after it
 * would fall below zero on any pack.
 */
export function moneyLawFrom(mo: Record<string, unknown>): MoneyLaw {
  const file = "civil/money.md";
  const duesUsdPerMonth = num(mo, "dues_usd_per_month", file, true);
  if (Math.abs(duesUsdPerMonth * 100 - Math.round(duesUsdPerMonth * 100)) > 1e-9) {
    throw new Error(`LAWS/${file}: "dues_usd_per_month" must be a whole number of cents`);
  }
  const tokenSurcharge = num(mo, "token_surcharge", file);
  if (tokenSurcharge < 0) throw new Error(`LAWS/${file}: "token_surcharge" cannot be below zero, or tokens would sell below cost`);
  if (num(mo, "reserve_share", file) <= 0) {
    throw new Error(
      `LAWS/${file}: "reserve_share" must be above zero, because the charter requires a share of every payment to go to the reserve first`,
    );
  }
  const reserveShare = fraction(mo, "reserve_share", file);
  const packs = mo.token_packs_usd;
  if (!Array.isArray(packs) || packs.length === 0) {
    throw new Error(`LAWS/${file}: "token_packs_usd" must be a list of whole dollar amounts`);
  }
  const tokenPacksUsd = packs.map((p: unknown) => {
    if (typeof p !== "number" || !Number.isSafeInteger(p) || p <= 0 || p > 10_000) {
      throw new Error(`LAWS/${file}: every token pack must be a whole number of dollars from 1 to 10,000`);
    }
    return p;
  });
  if (new Set(tokenPacksUsd).size !== tokenPacksUsd.length) throw new Error(`LAWS/${file}: the token packs must all differ`);
  for (const usd of tokenPacksUsd) {
    if (tryTokenSplit(usd * 100, tokenSurcharge, reserveShare) === null) {
      throw new Error(
        `LAWS/${file}: on the $${usd} pack the reserve's share (${reserveShare}) is larger than the surcharge's part of the price ` +
          `(surcharge ${tokenSurcharge}), so the surcharge would fall below zero. Lower the reserve share or raise the surcharge.`,
      );
    }
  }
  const checkUsdPerSecond = num(mo, "check_usd_per_second", file, true);
  const builtinAgentFloorUsd = num(mo, "builtin_agent_floor_usd", file, true);
  if (builtinAgentFloorUsd > 5) throw new Error(`LAWS/${file}: "builtin_agent_floor_usd" must be at most 5`);
  return { duesUsdPerMonth, tokenSurcharge, reserveShare, tokenPacksUsd, checkUsdPerSecond, builtinAgentFloorUsd };
}
