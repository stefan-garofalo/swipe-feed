import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Backstop for agent webhook deliveries whose scheduled action never ran.
crons.interval("redeliver stuck agent webhooks", { minutes: 10 }, internal.webhooks.sweep, {});

// Publish due posts/threads, recover stale claims, and retry relays. Replaces the need for a Vercel every-5-minutes
// cron on Hobby (vercel.json stays daily). Per-request hand-offs at runAt cover on-time publishing; this is the rock
// solid backstop.
crons.interval("publish due posts", { minutes: 5 }, internal.handoff.sweep, {});

export default crons;
