// The feed route: owner only; everything else happens live in the browser.
import { requireOwner } from "@/composition/routing/access";
import { FeedScreen } from "./feed-screen";

export const FeedPage = async () => {
  await requireOwner();
  return <FeedScreen />;
};
