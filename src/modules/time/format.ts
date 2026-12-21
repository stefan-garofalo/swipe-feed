// Times as the phone shows them: "Today 15:30", "12 min ago", "2 h 30 min", in the owner's time zone.
const DAY_MS = 864e5;

const dayKey = (date: Date, timeZone: string) => date.toLocaleDateString("en-CA", { timeZone });

/** A moment as a day and time in `timeZone`: "Today 15:30", "Tomorrow 9:00", "Fri, 12 Dec 18:00". */
export const formatMoment = (iso: string | null | undefined, timeZone: string) => {
  if (iso === null || iso === undefined || iso === "") {
    return "";
  }
  const date = new Date(iso);
  const now = new Date();
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    timeZone,
    weekday: "short",
  };
  if (date.getFullYear() !== now.getFullYear()) {
    options.year = "numeric";
  }
  let day = date.toLocaleDateString([], options);
  if (dayKey(date, timeZone) === dayKey(now, timeZone)) {
    day = "Today";
  } else if (dayKey(date, timeZone) === dayKey(new Date(now.getTime() + DAY_MS), timeZone)) {
    day = "Tomorrow";
  }
  return `${day} ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone })}`;
};

/** How long ago: "just now", "12 min ago", "3 h ago", "2 d ago". */
export const formatAgo = (iso: string | null | undefined) => {
  if (iso === null || iso === undefined || iso === "") {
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

/** A span of minutes: "45 min", "2 h", "2 h 30 min". */
export const formatMinutes = (minutes: number) => {
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} h`;
  }
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
  return `${minutes} min`;
};

/** Minutes after midnight as "HH:MM". */
export const formatClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Minutes after midnight of a moment in `timeZone`. */
export const minutesInZone = (date: Date, timeZone: string) => {
  const [hour = 0, minute = 0] = date
    .toLocaleTimeString("en-GB", { hour: "2-digit", hourCycle: "h23", minute: "2-digit", timeZone })
    .split(":")
    .map(Number);
  return hour * 60 + minute;
};

/** The city part of an IANA zone: "Europe/Rome" → "Rome". */
export const zoneCity = (timeZone: string) =>
  (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " ");

const pad = (value: number) => String(value).padStart(2, "0");

/** A `datetime-local` value for a moment, in the device's own zone. */
export const toLocalInput = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** The start of the next hour, as a `datetime-local` value. */
export const nextHourInput = () => {
  const date = new Date(Date.now() + 3600e3);
  date.setMinutes(0, 0, 0);
  return toLocalInput(date);
};

/** A `datetime-local` value as an ISO moment, or null when it is empty or not a date. */
export const fromLocalInput = (value: string) => {
  if (value === "") {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
