/** Natural law as the code sees it: the numbers from the front matter of `LAWS/natural/*.md`. */

export type TierName = "high" | "medium" | "low";

export interface TimeLaw {
  /** Length of one world day, in real seconds. */
  dayLengthSeconds: number;
}

export interface MovementLaw {
  boardingReachMeters: number;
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
  /** No one goes deeper than this below the sea. */
  deepestDiveMeters: number;
  /** No one stands higher than this above the sea. */
  highestReachMeters: number;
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
  visitorSeenSeconds: number;
  visitorReportSeconds: number;
}

export interface CitizenshipLaw {
  openSignUp: boolean;
  /** The sovereign's gift in whole dollars, and how many people may receive it. */
  welcomeGiftUsd: number;
  welcomeGifts: number;
  foundingCitizenName: string;
  /** Regular expression source a citizen's name must match. */
  namePattern: string;
  sessionLifetimeDays: number;
  /** Bound on the addresses kept from the closed waitlist. */
  waitlistMax: number;
  /**
   * How many people a citizen whose dues are paid may invite, counted by uses:
   * the uses left on their open codes plus everyone who joined on any of their
   * codes. The sovereign has no limit.
   */
  invitesPerPaidCitizen: number;
  /** Days an invite code lasts before it runs out. */
  inviteLifetimeDays: number;
  /** The most people one invite code may be made good for. */
  inviteCodeMaxUses: number;
  /** Building balance, in whole US dollars, that every invitation made from now on carries for each person it admits. */
  inviteGiftUsd: number;
  /** The most the sovereign may name as the gift for each person on one of his codes, in whole US dollars. */
  inviteGiftMaxUsd: number;
  /** How many sign-in codes one phone number may be texted in an hour. */
  signInCodesPerNumberPerHour: number;
  /** Codes texted to people joining across the whole world in an hour. */
  joinTextsPerHour: number;
  /** Names kept back that no citizen may take. */
  reservedNames: string[];
}

export interface MoneyLaw {
  duesUsdPerMonth: number;
  /** Fraction added to model cost, e.g. 0.3 for 30%. */
  tokenSurcharge: number;
  /** Fraction of every payment that posts to the reserve first. */
  reserveShare: number;
  /** The building-token packs on sale, in whole US dollars. */
  tokenPacksUsd: number[];
  /** What a second of a check costs to run, in US dollars, before the surcharge. */
  checkUsdPerSecond: number;
  /** The balance below which a session with the built-in agent does not start, and stops, in US dollars. */
  builtinAgentFloorUsd: number;
}

export interface BuildingLaw {
  maxWalkableFaces: number;
  maxWalkableGrade: number;
  boardingHeightMeters: number;
  maxTrianglesPerObject: number;
  maxMeshBytes: number;
  maxInstancesPerObject: number;
  maxRenderedTrianglesPerBuild: number;
  maxObjectSizeMeters: number;
  maxMaterialsPerObject: number;
  maxRecipeSourceBytes: number;
  maxMaterialNodes: number;
  maxMaterialGraphBytes: number;
  maxDisplacementFraction: number;
  sandboxTimeMs: number;
  sandboxMemoryMb: number;
  maxObjectsPerPlan: number;
  maxCallsPerPlan: number;
  lowestBaseMeters: number;
  highestTopMeters: number;
  draftLifetimeMinutes: number;
  maxSiteRadiusMeters: number;
  maxSiteMinutes: number;
  maxSiteTitleCharacters: number;
  maxPlaqueCharacters: number;
  /** Regular expression source a plaque's text must match. */
  plaqueCharacters: string;
  maxAgentKeysPerCitizen: number;
  maxRecipesPerPlan: number;
  /** Sandbox time all of a plan's recipes may use together, ms. */
  planSandboxTimeMs: number;
  /** Most bytes the record of a plan (its resolved objects, as JSON) may take. */
  maxPlanPayloadBytes: number;
  /** How far a plaque's face may stand outside its mesh's box, metres. */
  plaqueMarginMeters: number;
  checksPerMinute: number;
  commitsPerHour: number;
  /** How long a request in flight holds its key at most, seconds. */
  requestLockSeconds: number;
  maxObjectsPerCitizenPerDay: number;
  maxLiveSites: number;
}

export interface ProtectedThing {
  /** The object's handle, e.g. "monkeypod". */
  id: string;
  title: string;
  /** World x, z of its middle. */
  center: [number, number];
  keepClearMeters: number;
  /** The one citizen who may place it, once. */
  keeper: string;
  plaque: string;
}

/** Every number of law the server enforces. Built from the same front matter as NaturalLaw. */
export interface Law {
  natural: NaturalLaw & { presence: PresenceLaw; building: BuildingLaw };
  civil: { citizenship: CitizenshipLaw; money: MoneyLaw; protected: ProtectedThing[]; sand: SandLaw; speech: SpeechLaw; agents: AgentsLaw; petitions: PetitionsLaw; steward: StewardLaw; bills: BillsLaw };
}

/** Raw front matter of every file under LAWS/, keyed by path relative to LAWS/. */
export type LawFiles = Record<string, Record<string, unknown>>;

/** LAWS/civil/sand.md: building in sand on the beach, open to everyone. */
export interface SandLaw {
  materials: string[];
  maxAcrossMeters: number;
  maxHeightMeters: number;
  maxTriangles: number;
  maxObjectsPerBuild: number;
  waterlineMeters: number;
  beachHighestMeters: number;
  lifetimeHours: number;
  maxSandBuilds: number;
  visitorKeyMinutes: number;
  visitorKeysPerMinute: number;
  maxRecipesPerBuild: number;
  /** How far a sand build's base may be from the ground under it, metres. */
  restToleranceMeters: number;
  visitorChecksPerMinute: number;
  visitorCommitsPerHour: number;
  maxVisitorSites: number;
  visitorSiteMinutes: number;
  /** The plain sentence every visitor refusal carries. */
  needsCitizenship: string;
}

/** LAWS/civil/speech.md: citizens' posts in channels, public and permanent. */
export interface SpeechLaw {
  /** The channels that exist, by name without the "#". */
  channels: string[];
  maxPostCharacters: number;
  /** Most posts one citizen may make in any 60 seconds. */
  postsPerMinute: number;
  /** How many of a channel's newest posts are shown. */
  postsShown: number;
}

/** LAWS/civil/agents.md: what an agent's word covers. */
export interface AgentsLaw {
  maxModelNameCharacters: number;
  /** A commit needs a passing check of the same plan by the same key. */
  checkBeforeCommit: boolean;
  /** How many plans may wait for one citizen whose balance is short. */
  maxWaitingChecksPerCitizen: number;
  /** How long a waiting plan is kept, hours. */
  waitingCheckLifetimeHours: number;
  /** How long an agent's twinkle stays after its last act the world shows, seconds. */
  seenAtWorkSeconds: number;
  /** Longest name an agent may ask to be called in the world, characters. */
  maxAgentNameCharacters: number;
}

/** LAWS/civil/petitions.md: asking for a change, public and permanent. */
export interface PetitionsLaw {
  /** Longest petition, counted as people count characters (an emoji is one). */
  maxPetitionCharacters: number;
  /** Most petitions one citizen may file in any 24 hours. */
  petitionsPerCitizenPerDay: number;
}

/** LAWS/civil/steward.md: what the steward may spend, and how much citizens may ask it. */
export interface StewardLaw {
  /** Most the steward may spend in one calendar month, in US dollars. */
  stewardBudgetUsdPerMonth: number;
  /** Most messages one citizen may send the steward in a day. */
  stewardMessagesPerCitizenPerDay: number;
  /** Longest message a citizen may send the steward, in characters. */
  maxStewardMessageCharacters: number;
}

/** LAWS/civil/bills.md: bills that carry out accepted petitions, and the acts they become. */
export interface BillsLaw {
  /** Set aside for one review when deciding whether the month's budget has room for it, in US dollars. */
  reviewReserveUsd: number;
  /** Most lines one bill may change. */
  maxBillChangedLines: number;
}
