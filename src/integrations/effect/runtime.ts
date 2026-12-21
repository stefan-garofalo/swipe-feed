// Effect edge for the browser: the only module that runs the phone's Effect programs. Components and hooks get a
// Promise of an Outcome (never a rejection), so a failed call is one branch to render, not a try/catch. A signed-out
// answer sends the browser to the login page from here, once for every caller.
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type { BrowserFailure } from "./errors";

/** What a program ended with, ready for the UI: its value, or the message a toast shows. */
export type Outcome<A> =
  | { readonly ok: false; readonly message: string }
  | { readonly ok: true; readonly value: A };

const UNEXPECTED = "Something went wrong, try again";

const failed = <A>(message: string): Outcome<A> => ({ message, ok: false });

const fromCause = <A>(cause: Cause.Cause<BrowserFailure>): Outcome<A> =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => failed<A>(UNEXPECTED),
    onSome: (failure) => {
      // The login page itself answers 401 for a wrong passcode: show that message instead of reloading it.
      if (failure._tag === "SignedOut" && window.location.pathname !== "/login") {
        window.location.assign("/login");
      }
      return failed<A>(failure.message);
    },
  });

/** Run an I/O program; resolves with its Outcome. */
export const runOutcome = async <A>(
  program: Effect.Effect<A, BrowserFailure>,
): Promise<Outcome<A>> =>
  Exit.match(await Effect.runPromiseExit(program), {
    onFailure: (cause) => fromCause<A>(cause),
    onSuccess: (value): Outcome<A> => ({ ok: true, value }),
  });

/** Run a program that cannot fail (its failures are already handled), resolving with its value. */
export const runTask = <A>(program: Effect.Effect<A>): Promise<A> => Effect.runPromise(program);

/** Run a synchronous program that cannot fail (storage reads, feature checks). */
export const runNow = <A>(program: Effect.Effect<A>): A => Effect.runSync(program);
