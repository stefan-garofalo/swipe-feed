import "server-only";
// Who may see a page: the feed needs the owner's session; the sign-in page sends a signed-in owner to the feed.
import { redirect } from "next/navigation";
import { hasOwnerSession } from "@/entities/session/remote/server";

export const requireOwner = async () => {
  if (!(await hasOwnerSession())) {
    redirect("/login");
  }
};

export const redirectSignedIn = async () => {
  if (await hasOwnerSession()) {
    redirect("/");
  }
};
