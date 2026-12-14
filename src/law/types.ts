/** Natural law as the code sees it: the numbers from the front matter of `LAWS/natural/*.md`. */

export type TierName = "high" | "medium" | "low";

export interface TimeLaw {
  /** Length of one world day, in real seconds. */
  dayLengthSeconds: number;
}

export interface MovementLaw {
  ghostSpeedMetersPerSecond: number;
  worldRadiusMeters: number;
  lowestHeightMeters: number;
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
