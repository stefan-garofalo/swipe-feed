// X sends the browser back here. The one-time state (stored server-side by /api/x/connect) proves the owner started it,
// so this also works when an iPhone home-screen app finishes the sign-in in Safari, where the session cookie isn't.
import { getBackend } from "@/lib/backend";
import { finishConnect, originOf } from "@/lib/x/connect";

export const dynamic = "force-dynamic";

export const GET = async (request: Request) => {
  const home = originOf(request);
  let to = "";
  try {
    const result = await finishConnect(getBackend(), new URL(request.url).searchParams, {
      base: process.env.X_API_BASE || undefined,
    });
    to =
      "error" in result
        ? `${home}/?x=error&reason=${encodeURIComponent(result.error)}`
        : `${home}/?x=connected&as=${encodeURIComponent(result.username)}`;
  } catch (error) {
    console.error("x callback", error);
    const message = error instanceof Error ? error.message : String(error);
    to = `${home}/?x=error&reason=${encodeURIComponent(message.slice(0, 200))}`;
  }
  return new Response(null, {
    headers: { "cache-control": "no-store", location: to, "referrer-policy": "no-referrer" },
    status: 303,
  });
};
