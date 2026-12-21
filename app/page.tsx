import { redirect } from "next/navigation";
import { isOwner } from "@/lib/auth";
import FeedApp from "@/components/feed-app";

export const dynamic = "force-dynamic";

const Page = async () => {
  if (!(await isOwner())) {
    redirect("/login");
  }
  return <FeedApp />;
};

export default Page;
