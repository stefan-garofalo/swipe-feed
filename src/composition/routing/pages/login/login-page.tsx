// The sign-in page. A signed-in owner goes straight to the feed.
import type { Metadata } from "next";
import { redirectSignedIn } from "@/composition/routing/access";
import { LoginScreen } from "./login-screen";

export const loginMetadata: Metadata = { title: "Sign in · Feed" };

export const LoginPage = async () => {
  await redirectSignedIn();
  return <LoginScreen />;
};
