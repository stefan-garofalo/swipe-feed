"use client";
import { signIn } from "@/entities/session/remote";
import { SignInForm } from "@/features/sign-in";

export const LoginScreen = () => <SignInForm signIn={signIn} />;
