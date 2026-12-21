"use client";
// The passcode screen. A wrong passcode, too many tries, or no connection says so under the field.
import { useState } from "react";
import type { Outcome } from "@/integrations/effect";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/ui/field";
import { Input } from "@/ui/input";
import { Spinner } from "@/ui/spinner";

interface SignInFormProps {
  readonly signIn: (passcode: string) => Promise<Outcome<unknown>>;
}

export const SignInForm = ({ signIn }: SignInFormProps) => {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError("");
    const outcome = await signIn(passcode);
    if (outcome.ok) {
      window.location.replace("/");
      return;
    }
    setError(outcome.message === "sign in" ? "Sign in failed" : outcome.message);
    setBusy(false);
  };
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-2xl">Feed</CardTitle>
          <CardDescription>Enter your passcode.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            data-testid="login-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldGroup>
              <Field data-invalid={error !== ""}>
                <FieldLabel htmlFor="passcode">Passcode</FieldLabel>
                <Input
                  aria-invalid={error !== ""}
                  autoComplete="current-password"
                  // The only thing to do on this page is type the passcode.
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- a single-field sign-in page
                  autoFocus
                  className="h-11"
                  data-testid="passcode"
                  enterKeyHint="go"
                  id="passcode"
                  name="passcode"
                  onChange={(event) => {
                    setPasscode(event.target.value);
                  }}
                  required
                  type="password"
                  value={passcode}
                />
                <FieldError data-testid="login-error">{error === "" ? null : error}</FieldError>
              </Field>
              <Button className="h-11" data-testid="sign-in" disabled={busy} type="submit">
                {busy && <Spinner data-icon="inline-start" />}
                {busy ? "Signing in…" : "Sign in"}
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </main>
  );
};
