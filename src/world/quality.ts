/**
 * Quality tiers. Each tier sets everything that costs GPU time. The tier names
 * and the frame target come from LAWS/natural/performance.md.
 */
import type { PerformanceLaw, TierName } from "@/law/types";

export interface QualitySettings {
  name: TierName;
  /** Cap on window.devicePixelRatio, on a screen the size of the reference laptop's. See pixelRatioFor. */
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

/** The reference laptop's window, in CSS pixels: the screen the tiers' pixel ratios were tuned on. */
const REFERENCE_CSS_PIXELS = 1512 * 982;

/** A phone's GPU gets this share of the pixels the same tier draws on the reference laptop. */
const HANDHELD_SHARE = 0.6;

/**
 * The pixel ratio a tier draws at. On a computer it is the tier's own cap. A
 * phone has about a fifth of a laptop's CSS pixels on a screen three times as
 * fine, so the tier's cap alone would have it draw a 390 by 844 picture, soft
 * for no saving that matters. There the tier is a budget of pixels instead: a
 * share of what it draws on the reference laptop, at whatever ratio that
 * allows, up to what the screen can show.
 */
export function pixelRatioFor(
  tier: QualitySettings,
  devicePixelRatio: number,
  cssWidth: number,
  cssHeight: number,
  handheld: boolean,
): number {
  if (!handheld) return Math.min(devicePixelRatio, tier.maxPixelRatio);
  const cssPixels = Math.max(1, cssWidth * cssHeight);
  const forBudget = tier.maxPixelRatio * Math.sqrt((REFERENCE_CSS_PIXELS * HANDHELD_SHARE) / cssPixels);
  return Math.min(devicePixelRatio, Math.max(tier.maxPixelRatio, forBudget));
}

/**
 * The tier a screen starts at: high on a computer, low on a phone or tablet,
 * which would take many seconds and a lot of memory to find out that high is
 * beyond it. `handheld` is true when the main pointer is a finger.
 */
export function startingTier(handheld: boolean): TierName {
  return handheld ? "low" : "high";
}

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
 * is steady headroom. On the lowest tier it has one more thing to give: it
 * draws fewer pixels (`scale`), down to half the tier's ratio, and takes them
 * back when there is headroom. Fed with measured frame times; holds no clock
 * of its own.
 */
export class QualityController {
  readonly budgetMs: number;
  tier: TierName;
  /** When set (from ?tier=), the controller never changes tier. */
  readonly locked: boolean;

  /**
   * Share of the tier's pixel ratio to draw at, 1 down to MIN_SCALE. Below 1
   * only on the lowest tier, when even that falls behind.
   */
  scale = 1;

  private avgMs: number;
  private warmupSeconds: number;
  /** Climbs to a higher tier that had to be undone. After two, this screen has found its level. */
  private failedClimbs = 0;
  private overSeconds = 0;
  private underSeconds = 0;
  private cooldownSeconds = 0;
  /** Grows each time a step up has to be undone, so the tier stops flapping. */
  private upAfter = 8;
  private lastStepWasUp = false;

  /** Seconds over budget before stepping down. */
  static readonly DOWN_AFTER = 2;
  /** Seconds before stepping down when frames take more than FAR_OVER times the budget. */
  static readonly DOWN_AFTER_FAR_OVER = 0.75;
  static readonly FAR_OVER = 1.6;
  /** Seconds after starting that are not judged: pipelines are still compiling. */
  static readonly WARMUP = 2.5;
  /** One step of the resolution scale, and its floor. */
  static readonly SCALE_STEP = 0.85;
  static readonly MIN_SCALE = 0.5;
  /** Seconds of headroom before taking pixels back. */
  static readonly SCALE_UP_AFTER = 4;
  /** A frame longer than this is a pause (a hidden tab, a system dialog), counted as this much. */
  static readonly LONGEST_FRAME_MS = 250;
  /** Seconds of headroom before stepping up. */
  static readonly UP_AFTER = 8;
  /** Below this share of the budget counts as headroom. */
  static readonly HEADROOM = 0.6;

  constructor(law: PerformanceLaw, initial: TierName = "high", locked = false) {
    this.budgetMs = 1000 / law.targetFramesPerSecond;
    this.tier = initial;
    this.locked = locked;
    this.avgMs = this.budgetMs * 0.5;
    this.warmupSeconds = QualityController.WARMUP;
  }

  /**
   * Record one frame. `frameMs` is the measured frame time; `dtSeconds` is the
   * real time it covered. Returns the new tier if it changed, else null.
   */
  sample(frameMs: number, dtSeconds: number): TierName | null {
    if (this.locked) return null;
    if (this.warmupSeconds > 0) {
      this.warmupSeconds -= Math.min(dtSeconds, 1);
      return null;
    }
    this.avgMs += (Math.min(frameMs, QualityController.LONGEST_FRAME_MS) - this.avgMs) * 0.1;
    this.cooldownSeconds = Math.max(0, this.cooldownSeconds - dtSeconds);
    if (this.cooldownSeconds > 0) return null;
    // A pause is one frame of evidence, however long it lasted.
    dtSeconds = Math.min(dtSeconds, QualityController.LONGEST_FRAME_MS / 1000);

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
    const lowest = i === TIER_ORDER.length - 1;
    const farOver = this.avgMs > this.budgetMs * QualityController.FAR_OVER;
    const downAfter = farOver ? QualityController.DOWN_AFTER_FAR_OVER : QualityController.DOWN_AFTER;
    let next: TierName | null = null;
    if (this.overSeconds >= downAfter && !lowest) {
      next = TIER_ORDER[i + 1]!;
      if (this.lastStepWasUp) {
        this.upAfter = Math.min(this.upAfter * 2, 120);
        this.failedClimbs++;
      }
      this.lastStepWasUp = false;
    } else if (this.overSeconds >= downAfter && this.scale > QualityController.MIN_SCALE) {
      // Nothing lower to step to: draw fewer pixels.
      this.scale = Math.max(QualityController.MIN_SCALE, this.scale * QualityController.SCALE_STEP);
      this.settle(1.5);
    } else if (this.scale < 1 && this.underSeconds >= QualityController.SCALE_UP_AFTER) {
      this.scale = Math.min(1, this.scale / QualityController.SCALE_STEP);
      this.settle(1.5);
    } else if (this.scale === 1 && this.underSeconds >= this.upAfter && i > 0 && this.failedClimbs < 2) {
      next = TIER_ORDER[i - 1]!;
      this.lastStepWasUp = true;
    }
    if (next) {
      this.tier = next;
      this.settle(3);
    }
    return next;
  }

  /** After a change, forget the old measurements and wait before judging the new ones. */
  private settle(cooldownSeconds: number): void {
    this.overSeconds = 0;
    this.underSeconds = 0;
    this.cooldownSeconds = cooldownSeconds;
    this.avgMs = this.budgetMs * 0.75;
  }
}
