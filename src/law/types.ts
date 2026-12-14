/** Natural law as the code sees it: the numbers from the front matter of `LAWS/natural/*.md`. */

export type TierName = "high" | "medium" | "low";

export interface TimeLaw {
  /** Length of one world day, in real seconds. */
  dayLengthSeconds: number;
}

export interface MovementLaw {
  walkSpeedMetersPerSecond: number;
  runSpeedMetersPerSecond: number;
  swimSpeedMetersPerSecond: number;
  jumpHeightMeters: number;
  gravityMetersPerSecondSquared: number;
  eyeHeightMeters: number;
  bodyHeightMeters: number;
  /** In water deeper than this, a person swims. */
  swimDepthMeters: number;
  /** Whether anyone may fly. False: everyone walks, runs, jumps and swims. */
  flying: boolean;
  /** How far from the island's middle anyone can go. */
  worldRadiusMeters: number;
  /** Being retired: read only by the old ghost controls. */
  ghostSpeedMetersPerSecond: number;
  /** Being retired. */
  lowestHeightMeters: number;
  /** Being retired. */
  highestHeightMeters: number;
}

export interface PerformanceLaw {
  targetFramesPerSecond: number;
  referenceMachine: string;
  tiers: { name: TierName; summary: string }[];
}

export interface NaturalLaw {
  time: TimeLaw;
  movement: MovementLaw;
  performance: PerformanceLaw;
}

export interface PresenceLaw {
  /** Multiplier on the distance a step may cover, for network jitter. At least 1. */
  speedTolerance: number;
  presenceTimeoutSeconds: number;
}

export interface CitizenshipLaw {
  openSignUp: boolean;
  foundingCitizenName: string;
  /** Regular expression source a citizen's name must match. */
  namePattern: string;
  sessionLifetimeDays: number;
}

export interface MoneyLaw {
  duesUsdPerMonth: number;
  /** Fraction added to model cost, e.g. 0.3 for 30%. */
  tokenSurcharge: number;
  /** Fraction of every payment that posts to the reserve first. */
  reserveShare: number;
  /** The building-token packs on sale, in whole US dollars. */
  tokenPacksUsd: number[];
}

/** Every number of law the server enforces. Built from the same front matter as NaturalLaw. */
export interface Law {
  natural: NaturalLaw & { presence: PresenceLaw };
  civil: { citizenship: CitizenshipLaw; money: MoneyLaw };
}

/** Raw front matter of every file under LAWS/, keyed by path relative to LAWS/. */
export type LawFiles = Record<string, Record<string, unknown>>;
