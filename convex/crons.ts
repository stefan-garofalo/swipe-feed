import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Backstop for agent webhook deliveries whose scheduled action never ran.
crons.interval("redeliver stuck agent webhooks", { minutes: 10 }, internal.webhooks.sweep, {});

export default crons;
