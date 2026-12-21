// Small DOM and formatting helpers shared by the feed's modules.

export const $ = <T extends HTMLElement = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T => {
  const element = root.querySelector<T>(selector);
  if (!element) {
    throw new Error(`missing element ${selector}`);
  }
  return element;
};

export const $input = (selector: string) => $<HTMLInputElement>(selector);
export const $text = (selector: string) => $<HTMLTextAreaElement>(selector);
export const $button = (selector: string) => $<HTMLButtonElement>(selector);

export const $$ = <T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T[] => [...root.querySelectorAll<T>(selector)];

const ENTITIES = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);
export const esc = (value: number | string | null | undefined) =>
  String(value ?? "").replaceAll(/[&<>"]/gu, (char) => ENTITIES.get(char) ?? char);

export const store = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // private mode or storage full: preferences are a convenience
    }
  },
};

export const newKey = () =>
  (crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}${Math.random().toString(36).slice(2)}`
  ).replaceAll(/[^\w-]/gu, "");

const sameDay = (left: Date, right: Date, timeZone: string) =>
  left.toLocaleDateString("en-CA", { timeZone }) ===
  right.toLocaleDateString("en-CA", { timeZone });

export const fmtTime = (iso: string | null | undefined, timeZone: string) => {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  const today = new Date();
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    timeZone,
    weekday: "short",
  };
  if (date.getFullYear() !== today.getFullYear()) {
    options.year = "numeric";
  }
  let day = date.toLocaleDateString([], options);
  if (sameDay(date, today, timeZone)) {
    day = "Today";
  } else if (sameDay(date, new Date(Date.now() + 864e5), timeZone)) {
    day = "Tomorrow";
  }
  return `${day} ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone })}`;
};

export const ago = (iso: string | null | undefined) => {
  if (!iso) {
    return "";
  }
  const minutes = (Date.now() - new Date(iso).getTime()) / 60_000;
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${Math.round(minutes)} min ago`;
  }
  if (minutes < 1440) {
    return `${Math.round(minutes / 60)} h ago`;
  }
  return `${Math.round(minutes / 1440)} d ago`;
};

export const fmtMin = (minutes: number) => {
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} h`;
  }
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
  return `${minutes} min`;
};

export const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const pad = (value: number) => String(value).padStart(2, "0");

export const nextHourLocal = () => {
  const date = new Date(Date.now() + 3600e3);
  date.setMinutes(0, 0, 0);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
};

/** Bridge a callback-only browser API (a timer, canvas.toBlob) to a promise: the one place the feed builds one. */
export const settled = <T>(start: (resolve: (value: T) => void) => void) =>
  // oxlint-disable-next-line promise/avoid-new -- setTimeout and canvas.toBlob only take callbacks, and the es2023 lib has no Promise.withResolvers
  new Promise<T>((resolve) => {
    start(resolve);
  });

export const wait = async (ms: number) => {
  await settled<undefined>((resolve) => {
    setTimeout(resolve, ms);
  });
};

/** Play a video and ignore a refused autoplay: the poster stays. */
export const playVideo = async (video: HTMLVideoElement | null | undefined) => {
  try {
    await video?.play();
  } catch {
    // autoplay refused or the source went away: the poster stays
  }
};

/** navigator.standalone exists only in iOS home-screen apps. */
export const iosStandalone = () => "standalone" in navigator && navigator.standalone === true;

export const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);
