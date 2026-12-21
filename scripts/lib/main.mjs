// @ts-check
// The Effect edge of the CLIs: the only module that runs an Effect. It gives the program its settings source, runs
// it, and turns the outcome into the exit code. A typed failure prints as `<cli>: <message>` on stderr and exits 1,
// like the old `die`; a defect prints its cause the same way.
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { loadDotEnv } from "./settings.mjs";

/**
 * @typedef {object} MainOptions
 * @property {string} name the prefix of error lines (`feed`, `migrate`, `vercel-build`)
 * @property {boolean} dotEnv true to read `.env` in the repo root behind the real environment
 */

/**
 * @param {Cause.Cause<{ readonly message: string }>} cause why the program stopped
 * @returns {string} the message to print
 */
const reasonOf = (cause) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" ? failure.value.message : Cause.pretty(cause);
};

/**
 * Runs a CLI program to its exit code and exits with it (0 lets the process end on its own).
 * @param {Effect.Effect<number, { readonly message: string }>} program the command, its services provided
 * @param {MainOptions} options how to run it
 * @returns {Promise<void>} settles when the program is done
 */
export const runMain = async (program, { dotEnv, name }) => {
  const settings = dotEnv ? ConfigProvider.layer(loadDotEnv(process.env)) : Layer.empty;
  const code = await Effect.runPromise(
    program.pipe(
      Effect.provide(settings),
      Effect.catchCause((cause) => Console.error(`${name}: ${reasonOf(cause)}`).pipe(Effect.as(1))),
    ),
  );
  if (code !== 0) {
    process.exit(code);
  }
};
