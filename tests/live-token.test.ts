// The phone's answer to a refused Convex token: the ConvexError Convex raises becomes TokenRefused, the session mints
// a fresh token, and the write runs once more with it.
import { ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { liveWrite, tokenRefusalOf, withFreshToken } from "@/integrations/convex";

const refuse = (message: string) => Promise.reject(new ConvexError(message));
const offline = () => liveWrite(() => Promise.reject(new Error("offline")));

describe("a refused live token", () => {
  it("is told apart from other failures", () => {
    for (const message of [
      "owner token expired",
      "bad owner token",
      "view token expired",
      "bad view token",
    ]) {
      expect(tokenRefusalOf(new ConvexError(message))).toBe(message);
    }
    expect(tokenRefusalOf(new ConvexError("unknown item"))).toBeNull();
    expect(tokenRefusalOf(new Error("owner token expired"))).toBeNull();
  });

  it("is a TokenRefused failure of the write, any other rejection a NetworkFailed", async () => {
    const token = await Effect.runPromiseExit(liveWrite(() => refuse("owner token expired")));
    const network = await Effect.runPromiseExit(
      liveWrite(() => Promise.reject(new Error("offline"))),
    );
    expect(Exit.isFailure(token) && JSON.stringify(token.cause)).toContain("TokenRefused");
    expect(Exit.isFailure(network) && JSON.stringify(network.cause)).toContain("NetworkFailed");
  });

  it("renews the token and runs the write once more with the fresh one", async () => {
    const seen: string[] = [];
    const write = (token: string) =>
      liveWrite(() => {
        seen.push(token);
        return token === "old" ? refuse("owner token expired") : Promise.resolve({ ok: true });
      });
    const result = await Effect.runPromise(
      withFreshToken(write, "old", () => Promise.resolve("new")),
    );
    expect(result).toStrictEqual({ ok: true });
    expect(seen).toStrictEqual(["old", "new"]);
  });

  it("gives up after one retry, or when no fresh token can be minted", async () => {
    const seen: string[] = [];
    const write = (token: string) =>
      liveWrite(() => {
        seen.push(token);
        return refuse("bad owner token");
      });
    const twice = await Effect.runPromiseExit(
      withFreshToken(write, "old", () => Promise.resolve("new")),
    );
    const none = await Effect.runPromiseExit(
      withFreshToken(write, "old", () => Promise.resolve(null)),
    );
    expect(Exit.isFailure(twice)).toBeTruthy();
    expect(Exit.isFailure(none)).toBeTruthy();
    expect(seen).toStrictEqual(["old", "new", "old"]);
  });

  it("does not retry a write that failed for another reason", async () => {
    let renewed = 0;
    const exit = await Effect.runPromiseExit(
      withFreshToken(offline, "old", () => {
        renewed += 1;
        return Promise.resolve("new");
      }),
    );
    expect(Exit.isFailure(exit)).toBeTruthy();
    expect(renewed).toBe(0);
  });
});
