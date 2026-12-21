// @ts-check
// The Vercel build (vercel.json buildCommand). With CONVEX_DEPLOY_KEY set, push the Convex schema and functions and
// build against that deployment (`convex deploy` sets NEXT_PUBLIC_CONVEX_URL for the build). Without it, a plain
// `next build`: the app builds with no Convex, webhook or session env at all and reports what is missing at runtime.
import { spawn } from "node:child_process";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { CliFailure } from "./failure.mjs";

/**
 * @typedef {object} BuildPlan
 * @property {string} notice the line printed before the build
 * @property {string} command the program to run
 * @property {ReadonlyArray<string>} args its arguments
 */

/**
 * Which build to run.
 * @param {string} deployKey CONVEX_DEPLOY_KEY ("" when unset)
 * @returns {BuildPlan} a Convex deploy wrapping the build when the key has text, else the plain build
 */
export const buildPlan = (deployKey) =>
  deployKey.trim() === ""
    ? {
        args: ["run", "build"],
        command: "npm",
        notice: "vercel-build: CONVEX_DEPLOY_KEY is not set, building without a Convex deploy",
      }
    : {
        args: ["convex", "deploy", "--cmd", "npm run build"],
        command: "npx",
        notice: "vercel-build: CONVEX_DEPLOY_KEY is set, deploying Convex then building",
      };

/**
 * Runs a program with this process's stdio and environment.
 * @param {BuildPlan} plan what to run
 * @returns {Effect.Effect<number, CliFailure>} its exit code (1 when a signal ended it); a failed start fails
 */
const run = ({ args, command }) =>
  Effect.callback((resume) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", (failure) => {
      resume(Effect.fail(new CliFailure({ message: failure.message })));
    });
    child.once("exit", (code) => {
      resume(Effect.succeed(code ?? 1));
    });
    return Effect.sync(() => child.kill());
  });

/** `npm run vercel-build`: prints which build it runs, runs it, and answers its exit code. */
export const vercelBuild = Effect.gen(function* () {
  const deployKey = yield* Effect.orDie(
    Config.String("CONVEX_DEPLOY_KEY").pipe(Config.withDefault("")),
  );
  const plan = buildPlan(deployKey);
  yield* Console.log(plan.notice);
  return yield* run(plan);
});
