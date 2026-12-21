import { SESSION_COOKIE } from "@/lib/auth";
import { json } from "@/lib/http";

export const POST = () => {
  const res = json({ ok: true });
  res.headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  );
  return res;
};
