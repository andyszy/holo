/**
 * Quality tiers. Each tier sets everything that costs GPU time. The tier names
 * and the frame target come from LAWS/natural/performance.md.
 */
import type { PerformanceLaw, TierName } from "@/law/types";

export interface QualitySettings {
  name: TierName;
  /** Cap on window.devicePixelRatio. */
  maxPixelRatio: number;
  /** Width and height of the sun's shadow map, in texels. */
  shadowMapSize: number;
  /** Water reflection resolution, as a fraction of the screen. */
  waterResolutionScale: number;
  /** Island heightfield cells per side. Changing it rebuilds the island mesh. */
  islandSegments: number;
  grassDensity: number;
  grassRadius: number;
  /**
   * Cloud Lab sky: canvas size as a fraction of the drawing buffer per axis, and
   * its quality (0 favours motion). Null keeps three's SkyMesh.
   */
  clouds: { scale: number; quality: 0 | 1 } | null;
}

export const TIERS: Record<TierName, QualitySettings> = {
  high: { name: "high", maxPixelRatio: 1.75, shadowMapSize: 2048, waterResolutionScale: 0.4, islandSegments: 192, grassDensity: 1, grassRadius: 30, clouds: { scale: 0.18, quality: 0 } },
  medium: { name: "medium", maxPixelRatio: 1.5, shadowMapSize: 1024, waterResolutionScale: 0.35, islandSegments: 160, grassDensity: 0.5, grassRadius: 30, clouds: { scale: 0.15, quality: 0 } },
  low: { name: "low", maxPixelRatio: 1, shadowMapSize: 512, waterResolutionScale: 0.25, islandSegments: 128, grassDensity: 0.12, grassRadius: 18, clouds: null },
};

export const TIER_ORDER: readonly TierName[] = ["high", "medium", "low"];

export function isTierName(v: unknown): v is TierName {
  return v === "high" || v === "medium" || v === "low";
}

/** Check that the tiers in the code match the tiers named in law. */
export function assertTiersMatchLaw(law: PerformanceLaw): void {
  const named = law.tiers.map((t) => t.name).join(",");
  if (named !== TIER_ORDER.join(",")) {
    throw new Error(`performance law names tiers ${named}, code has ${TIER_ORDER.join(",")}`);
  }
}

/**
 * Steps down a tier when frame time stays over budget, and back up when there
 * is steady headroom. Fed with measured frame times; holds no clock of its own.
 */
export class QualityController {
  readonly budgetMs: number;
  tier: TierName;
  /** When set (from ?tier=), the controller never changes tier. */
  readonly locked: boolean;

  private avgMs: number;
  private overSeconds = 0;
  private underSeconds = 0;
  private cooldownSeconds = 0;
  /** Grows each time a step up has to be undone, so the tier stops flapping. */
  private upAfter = 8;
  private lastStepWasUp = false;

  /** Seconds over budget before stepping down. */
  static readonly DOWN_AFTER = 2;
  /** Seconds of headroom before stepping up. */
  static readonly UP_AFTER = 8;
  /** Below this share of the budget counts as headroom. */
  static readonly HEADROOM = 0.6;

  constructor(law: PerformanceLaw, initial: TierName = "high", locked = false) {
    this.budgetMs = 1000 / law.targetFramesPerSecond;
    this.tier = initial;
    this.locked = locked;
    this.avgMs = this.budgetMs * 0.5;
  }

  /**
   * Record one frame. `frameMs` is the measured frame time; `dtSeconds` is the
   * real time it covered. Returns the new tier if it changed, else null.
   */
  sample(frameMs: number, dtSeconds: number): TierName | null {
    if (this.locked) return null;
    this.avgMs += (frameMs - this.avgMs) * 0.1;
    this.cooldownSeconds = Math.max(0, this.cooldownSeconds - dtSeconds);
    if (this.cooldownSeconds > 0) return null;

    if (this.avgMs > this.budgetMs) {
      this.overSeconds += dtSeconds;
      this.underSeconds = 0;
    } else if (this.avgMs < this.budgetMs * QualityController.HEADROOM) {
      this.underSeconds += dtSeconds;
      this.overSeconds = 0;
    } else {
      this.overSeconds = 0;
      this.underSeconds = 0;
    }

    const i = TIER_ORDER.indexOf(this.tier);
    let next: TierName | null = null;
    if (this.overSeconds >= QualityController.DOWN_AFTER && i < TIER_ORDER.length - 1) {
      next = TIER_ORDER[i + 1]!;
      if (this.lastStepWasUp) this.upAfter = Math.min(this.upAfter * 2, 120);
      this.lastStepWasUp = false;
    } else if (this.underSeconds >= this.upAfter && i > 0) {
      next = TIER_ORDER[i - 1]!;
      this.lastStepWasUp = true;
    }
    if (next) {
      this.tier = next;
      this.overSeconds = 0;
      this.underSeconds = 0;
      this.cooldownSeconds = 3;
      this.avgMs = this.budgetMs * 0.75;
    }
    return next;
  }
}
