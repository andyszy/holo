/**
 * The world's fixed schedules. Times are UTC, off the top of the hour.
 */
import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

// Wake the steward for any petition still waiting: one whose tries it gave up on, or every one after a month's budget ran out.
crons.hourly("steward's hourly sweep", { minuteUTC: 17 }, internal.rulings.sweep);

// One line on the public books for each earlier day's private answers to citizens (convex/stewardBooks.ts).
crons.daily("steward's daily line", { hourUTC: 0, minuteUTC: 23 }, internal.stewardBooks.postDays);

// Drop waiting plans and stored answers that ran out, with their files, whether or not their citizen comes back (convex/checks.ts).
crons.daily("waiting plans' daily sweep", { hourUTC: 1, minuteUTC: 41 }, internal.checks.sweepExpired);

// Forget agents' twinkles no page shows any more (convex/beings.ts).
crons.interval("agents seen at work, swept", { minutes: 5 }, internal.beings.sweep);

// Keep only the recent, aggregate build outcomes for operator diagnosis.
crons.daily("agent diagnostics' daily sweep", { hourUTC: 2, minuteUTC: 19 }, internal.agentDiagnostics.sweep);

// Drop rows for visitors whose pages went quiet (convex/visitors.ts).
crons.interval("visitors' rows, swept", { minutes: 5 }, internal.visitors.sweep);

export default crons;
