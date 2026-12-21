import { redirect } from "next/navigation";
import { isOwner } from "@/lib/auth";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Feed" };

const LoginPage = async () => {
  if (await isOwner()) {
    redirect("/");
  }
  return <LoginForm />;
};

export default LoginPage;
