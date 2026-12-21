// JSON responses. Every API answer is uncached; an error answers `{ "error": message }` with its status.

/** Anything an API route answers with: JSON values, where an absent optional field is simply left out. */
export type ResponseBody =
  | boolean
  | number
  | string
  | null
  | readonly ResponseBody[]
  | { readonly [key: string]: ResponseBody | undefined };

export const json = (
  data: ResponseBody,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
) => Response.json(data, { headers: { "cache-control": "no-store", ...headers }, status });

export const errorJson = (message: string, status: number) => json({ error: message }, status);

/** Links shown in the app: plain https URLs only (no javascript: or data: schemes). */
export const httpsUrl = (value: string) => {
  const url = value.trim();
  return /^https:\/\/[^\s"'<>`]+$/u.test(url) ? url : null;
};
