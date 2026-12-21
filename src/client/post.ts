// The post sheet: caption with options as chips, an optional quote link, and when (Schedule, Pick time, Now).
// Also the shared hot-hours slot line, used by the thread sheet too.
import { quoteUrl, xLength } from "@/lib/x/text";
import { attempt, attemptThen, toWhen } from "./app";
import type { App, When } from "./app";
import {
  $,
  $$,
  $button,
  $input,
  $text,
  esc,
  fmtMin,
  fmtTime,
  hhmm,
  newKey,
  nextHourLocal,
} from "./dom";
import type { Card, Schedule } from "./types";

export interface Slots {
  fetch: (force?: boolean) => Promise<string | null>;
  line: (box: HTMLElement, when: When, at: HTMLInputElement) => void;
  reset: () => void;
  useOption: (box: HTMLTextAreaElement, text: string, typed: boolean) => void;
  value: () => string | null;
  windowText: () => string;
}

const DEFAULT_START = 900;
const DEFAULT_END = 1140;

export const createSlots = (app: App): Slots => {
  let slot: string | null = null;
  let slotAt = 0;
  const city = () => (app.tz.split("/").pop() ?? app.tz).replaceAll("_", " ");
  const windowText = () =>
    `${hhmm(app.sched.windowStart ?? DEFAULT_START)}–${hhmm(app.sched.windowEnd ?? DEFAULT_END)} ${city()}`;
  return {
    fetch: async (force = false) => {
      if (!force && slot && Date.now() - slotAt < 30_000) {
        return slot;
      }
      try {
        const next = await app.api<{ at: string; schedule?: Schedule }>("/api/next-slot");
        slot = next.at;
        slotAt = Date.now();
        if (next.schedule) {
          app.sched = next.schedule;
          app.tz = next.schedule.timeZone ?? app.tz;
        }
      } catch {
        slot = null;
      }
      return slot;
    },
    line: (box, when, at) => {
      box.classList.remove("warn");
      if (when === "auto") {
        box.innerHTML = slot
          ? `Next free slot: <b>${esc(fmtTime(slot, app.tz))}</b> · hot hours ${esc(windowText())}, ${esc(fmtMin(app.sched.spacingMin ?? app.spacing))} apart`
          : "Finding the next slot…";
        return;
      }
      if (when === "now") {
        box.textContent = `Goes out in ${app.sched.holdSeconds ?? 30} s, outside the hot-hours plan. Undo until then.`;
        return;
      }
      const picked = at.value ? new Date(at.value) : null;
      if (!picked || Number.isNaN(picked.getTime())) {
        box.textContent = "";
        return;
      }
      const [hour = 0, minute = 0] = picked
        .toLocaleTimeString("en-GB", {
          hour: "2-digit",
          hourCycle: "h23",
          minute: "2-digit",
          timeZone: app.tz,
        })
        .split(":")
        .map(Number);
      const minutes = hour * 60 + minute;
      const inside =
        minutes >= (app.sched.windowStart ?? DEFAULT_START) &&
        minutes <= (app.sched.windowEnd ?? DEFAULT_END);
      box.textContent = inside
        ? `Inside hot hours (${windowText()})`
        : `Outside hot hours (${windowText()}): ${fmtTime(picked.toISOString(), app.tz)} ${city()} time`;
      box.classList.toggle("warn", !inside);
    },
    reset: () => {
      slot = null;
    },
    /** Caption options: a tap fills the box while it holds untouched text; once you have typed, a tap adds it at the end. */
    useOption: (box, text, typed) => {
      const current = box.value.trim();
      box.value = !current || !typed ? text : `${current}\n\n${text}`;
      box.focus({ preventScroll: true });
      box.setSelectionRange(box.value.length, box.value.length);
    },
    value: () => slot,
    windowText,
  };
};

interface PostResult {
  requestId: string;
  runAt: string;
  when: When;
}

export const initPost = (app: App, slots: Slots) => {
  let when: When = "auto";
  let typed = false;
  let postKey = "";
  let options: string[] = [];
  const caption = $text("#pCap");
  const quote = $input("#pQuote");
  const at = $input("#pAt");
  const go = $button("#pGo");

  const updateButton = () => {
    const text = caption.value.trim();
    const length = xLength(text);
    $("#pCount").textContent = `${length} / ${app.captionMax}`;
    $("#pCount").classList.toggle("over", length > app.captionMax);
    const link = quote.value.trim();
    const linkOk = !link || Boolean(quoteUrl(link));
    const slot = slots.value();
    go.disabled =
      !text ||
      length > app.captionMax ||
      !linkOk ||
      (when === "at" && !at.value) ||
      (when === "auto" && !slot);
    const kind = link && linkOk ? "quote post" : "post";
    if (when === "at" && at.value) {
      go.textContent = `Schedule ${kind} for ${fmtTime(new Date(at.value).toISOString(), app.tz)}`;
    } else if (when === "auto") {
      go.textContent = slot ? `Schedule ${kind} for ${fmtTime(slot, app.tz)}` : "Schedule";
    } else {
      go.textContent = kind === "quote post" ? "Quote post now" : "Post now";
    }
  };

  /** Fetch the next free slot, then show it. */
  const showSlot = async () => {
    await slots.fetch();
    slots.line($("#pSlot"), when, at);
    updateButton();
  };

  const setWhen = (next: When) => {
    when = next;
    for (const button of $$("#pWhen button")) {
      button.classList.toggle("on", button.dataset.w === next);
    }
    at.hidden = next !== "at";
    if (next === "at" && !at.value) {
      at.value = nextHourLocal();
    }
    if (next === "auto") {
      void showSlot();
    }
    slots.line($("#pSlot"), next, at);
    updateButton();
  };

  /** The quote link is editable; the preview shows only for the link the agent supplied. */
  const drawQuote = (card: Card | undefined) => {
    const link = quote.value.trim();
    const preview = $("#pQPrev");
    quote.classList.toggle("bad", Boolean(link) && !quoteUrl(link));
    const known = card?.quote ?? null;
    const href = quoteUrl(link) ?? (known ? quoteUrl(known.url) : null);
    if (known && link && (link.startsWith(known.url) || (href && quoteUrl(known.url) === href))) {
      preview.hidden = false;
      const who = `<b>${esc(known.name)}</b> <span>@${esc(known.handle)}</span>`;
      const head = href
        ? `<a class="qhead" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${who}</a>`
        : who;
      const open = href
        ? `<a class="qopen" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open on X</a>`
        : "";
      preview.innerHTML = `${head}<p>${esc(known.text)}</p>${open}`;
    } else {
      preview.hidden = true;
      preview.innerHTML = "";
    }
    updateButton();
  };

  const openPost = () => {
    const card = app.items[app.idx];
    if (!card) {
      return;
    }
    if (card.thread) {
      app.view.snapBack();
      app.actions.openThread(card);
      return;
    }
    if (app.current) {
      app.current.style.transform = "translateX(60px) rotate(3deg)";
    }
    caption.value = card.caption;
    typed = false;
    postKey = newKey();
    options = [...new Set(card.alts.filter((alt) => alt && alt !== card.caption))];
    $("#pChips").innerHTML = options
      .map(
        (option, index) =>
          `<button class="chip" type="button" data-i="${index}">${esc(option)}</button>`,
      )
      .join("");
    $("#pChipHint").hidden = !options.length;
    const notes = [
      card.numbers ? esc(card.numbers) : "",
      card.source ? `Source: ${esc(card.source)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    $("#pNotes").hidden = !notes;
    $("#pNotes").innerHTML = notes ? `<span>Notes</span>${notes}` : "";
    quote.value = card.quote?.url ?? "";
    drawQuote(card);
    setWhen("auto");
    app.openSheet("#shPost");
    if (!card.caption) {
      app.timers.push(
        window.setTimeout(() => {
          caption.focus({ preventScroll: true });
        }, 320),
      );
    }
  };

  /** Undo a post until it is handed to X: stops it and reopens the post sheet with the text as it was. */
  const undoPost = (card: Card, text: string) => {
    void attempt(app, async () => {
      await app.api("/api/decide", { action: "undo", id: card.id });
      app.handled.delete(card.id);
      app.items.splice(app.idx, 0, { ...card, caption: text, deferred: null });
      app.view.render();
      openPost();
      app.toast("Stopped. Back to your draft");
      app.view.refreshDot();
    });
  };

  app.listen($("#pChips"), "click", (event) => {
    const chip =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".chip") : null;
    const option = chip ? options[Number(chip.dataset.i)] : undefined;
    if (chip && option !== undefined) {
      slots.useOption(caption, option, typed);
      chip.classList.add("used");
      updateButton();
    }
  });
  for (const button of $$("#pWhen button")) {
    app.listen(button, "click", () => {
      setWhen(toWhen(button.dataset.w));
    });
  }
  app.listen(caption, "input", () => {
    typed = true;
    updateButton();
  });
  app.listen(at, "input", () => {
    slots.line($("#pSlot"), when, at);
    updateButton();
  });
  app.listen(quote, "input", () => {
    drawQuote(app.items[app.idx]);
  });
  app.listen(go, "click", () => {
    const card = app.items[app.idx];
    if (!card) {
      return;
    }
    const text = caption.value.trim();
    const scheduleAt = when === "at" ? new Date(at.value).toISOString() : null;
    go.disabled = true;
    void attemptThen(
      app,
      async () => {
        const result = await app.api<PostResult>("/api/decide", {
          action: "post",
          caption: text,
          id: card.id,
          key: postKey,
          quoteUrl: quote.value.trim() || null,
          scheduleAt,
          when,
        });
        app.closeSheet(true);
        app.view.advance(1);
        slots.reset();
        const undo = () => {
          undoPost(card, text);
        };
        if (result.when === "now") {
          const seconds = Math.max(
            1,
            Math.round((new Date(result.runAt).getTime() - Date.now()) / 1000),
          );
          app.toast(`Posting in ${seconds} s`, undo, 90_000);
        } else {
          app.toast(`Scheduled ${fmtTime(result.runAt, app.tz)}`, undo, 8000);
        }
        app.view.refreshDot();
      },
      updateButton,
    );
  });
  return { openPost };
};
