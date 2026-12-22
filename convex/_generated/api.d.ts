/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as acts from "../acts.js";
import type * as agents from "../agents.js";
import type * as agentDiagnostics from "../agentDiagnostics.js";
import type * as auth from "../auth.js";
import type * as beach from "../beach.js";
import type * as beings from "../beings.js";
import type * as billDrafts from "../billDrafts.js";
import type * as billKinds from "../billKinds.js";
import type * as billing from "../billing.js";
import type * as bills from "../bills.js";
import type * as buildNode from "../buildNode.js";
import type * as builds from "../builds.js";
import type * as builtin_agentsApi from "../builtin/agentsApi.js";
import type * as builtin_index from "../builtin/index.js";
import type * as builtin_meter from "../builtin/meter.js";
import type * as builtin_relay from "../builtin/relay.js";
import type * as builtinAgent from "../builtinAgent.js";
import type * as builtinStop from "../builtinStop.js";
import type * as chat from "../chat.js";
import type * as messages from "../messages.js";
import type * as checkWords from "../checkWords.js";
import type * as checks from "../checks.js";
import type * as citizens from "../citizens.js";
import type * as claim from "../claim.js";
import type * as clock from "../clock.js";
import type * as conversations from "../conversations.js";
import type * as crons from "../crons.js";
import type * as errors from "../errors.js";
import type * as functions from "../functions.js";
import type * as github from "../github.js";
import type * as guide from "../guide.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as kinds from "../kinds.js";
import type * as law from "../law.js";
import type * as ledger from "../ledger.js";
import type * as ledgerKinds from "../ledgerKinds.js";
import type * as limits from "../limits.js";
import type * as log from "../log.js";
import type * as model from "../model.js";
import type * as office from "../office.js";
import type * as payments from "../payments.js";
import type * as person from "../person.js";
import type * as petitions from "../petitions.js";
import type * as phone from "../phone.js";
import type * as presence from "../presence.js";
import type * as repairKinds from "../repairKinds.js";
import type * as repairs from "../repairs.js";
import type * as rulings from "../rulings.js";
import type * as sand from "../sand.js";
import type * as secrets from "../secrets.js";
import type * as share from "../share.js";
import type * as sites from "../sites.js";
import type * as steward_charter from "../steward/charter.js";
import type * as steward_harness from "../steward/harness.js";
import type * as steward_index from "../steward/index.js";
import type * as steward_prices from "../steward/prices.js";
import type * as steward_prompt from "../steward/prompt.js";
import type * as steward_types from "../steward/types.js";
import type * as stewardBooks from "../stewardBooks.js";
import type * as stripe from "../stripe.js";
import type * as takedowns from "../takedowns.js";
import type * as texts from "../texts.js";
import type * as tidebells from "../tidebells.js";
import type * as tokens from "../tokens.js";
import type * as visitors from "../visitors.js";
import type * as waitlist from "../waitlist.js";
import type * as watch from "../watch.js";
import type * as world from "../world.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  acts: typeof acts;
  agents: typeof agents;
  agentDiagnostics: typeof agentDiagnostics;
  auth: typeof auth;
  beach: typeof beach;
  beings: typeof beings;
  billDrafts: typeof billDrafts;
  billKinds: typeof billKinds;
  billing: typeof billing;
  bills: typeof bills;
  buildNode: typeof buildNode;
  builds: typeof builds;
  "builtin/agentsApi": typeof builtin_agentsApi;
  "builtin/index": typeof builtin_index;
  "builtin/meter": typeof builtin_meter;
  "builtin/relay": typeof builtin_relay;
  builtinAgent: typeof builtinAgent;
  builtinStop: typeof builtinStop;
  chat: typeof chat;
  messages: typeof messages;
  checkWords: typeof checkWords;
  checks: typeof checks;
  citizens: typeof citizens;
  claim: typeof claim;
  clock: typeof clock;
  conversations: typeof conversations;
  crons: typeof crons;
  errors: typeof errors;
  functions: typeof functions;
  github: typeof github;
  guide: typeof guide;
  http: typeof http;
  invites: typeof invites;
  kinds: typeof kinds;
  law: typeof law;
  ledger: typeof ledger;
  ledgerKinds: typeof ledgerKinds;
  limits: typeof limits;
  log: typeof log;
  model: typeof model;
  office: typeof office;
  payments: typeof payments;
  person: typeof person;
  petitions: typeof petitions;
  phone: typeof phone;
  presence: typeof presence;
  repairKinds: typeof repairKinds;
  repairs: typeof repairs;
  rulings: typeof rulings;
  sand: typeof sand;
  secrets: typeof secrets;
  share: typeof share;
  sites: typeof sites;
  "steward/charter": typeof steward_charter;
  "steward/harness": typeof steward_harness;
  "steward/index": typeof steward_index;
  "steward/prices": typeof steward_prices;
  "steward/prompt": typeof steward_prompt;
  "steward/types": typeof steward_types;
  stewardBooks: typeof stewardBooks;
  stripe: typeof stripe;
  takedowns: typeof takedowns;
  texts: typeof texts;
  tidebells: typeof tidebells;
  tokens: typeof tokens;
  visitors: typeof visitors;
  waitlist: typeof waitlist;
  watch: typeof watch;
  world: typeof world;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authClaim: import("../authClaim/_generated/component.js").ComponentApi<"authClaim">;
};
