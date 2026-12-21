// Threads: one screen for the whole thread (every post's media and text, in order). Text saves as you type; order
// changes save at once. Also "Make a thread" from ticked cards and "Add a piece".
import { xLength } from "@/lib/x/text";
import { attempt, attemptThen, toWhen } from "./app";
import type { App, When } from "./app";
import { $, $$, $button, $input, errorText, esc, fmtTime, nextHourLocal, playVideo } from "./dom";
import type { Slots } from "./post";
import { asCard } from "./types";
import type { Card, Part } from "./types";

interface Draft {
  card: Card;
  id: string;
  parts: Part[];
  threadId: string;
  title: string;
}

const autosize = (area: HTMLTextAreaElement) => {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + 2}px`;
};

const partHtml = (part: Part, index: number, total: number) => {
  const ratio = part.aspect ? 1 / part.aspect : 1;
  let media = "";
  if (part.media && part.kind === "video") {
    media = `<div class="tm" data-v="${index}" style="aspect-ratio:${ratio}"><video src="${esc(part.media)}" poster="${esc(part.thumb ?? "")}" muted loop playsinline preload="none"></video><div class="play"><svg viewBox="0 0 24 24"><path d="M8 5l12 7-12 7z"/></svg></div></div>`;
  } else if (part.media) {
    media = `<div class="tm" style="aspect-ratio:${ratio}"><img src="${esc(part.media)}" alt="" loading="lazy"></div>`;
  }
  const alts = [...new Set((part.alts ?? []).filter((alt) => alt && alt !== part.text))];
  const chips = alts.length
    ? `<div class="tchips">${alts.map((alt) => `<button class="chip" type="button" data-i="${index}">${esc(alt)}</button>`).join("")}</div>`
    : "";
  return `<div class="tp"><div class="tn">${index + 1}</div><div class="tb"><div class="tr">${media}
    <textarea data-i="${index}" rows="2" autocapitalize="sentences" spellcheck="true" placeholder="${part.media ? "Text for this post" : "Text post"}">${esc(part.text)}</textarea></div>
    ${chips}
    <div class="tf"><span class="nm" data-c="${index}"></span>
      <button type="button" data-up="${index}" aria-label="Move up"${index === 0 ? " disabled" : ""}>↑</button><button type="button" data-dn="${index}" aria-label="Move down"${index === total - 1 ? " disabled" : ""}>↓</button><button type="button" data-rm="${index}" aria-label="Remove from thread"${total < 2 ? " disabled" : ""}>×</button></div>
  </div></div>`;
};

export const initThreads = (app: App, slots: Slots, openEdit: (thread: Card) => void) => {
  let draft: Draft | null = null;
  let dirty = false;
  let saveTimer = 0;
  let saving: Promise<void> | null = null;
  let when: When = "auto";
  let make: { list: Card[]; on: Set<string> } | null = null;
  const typed = new Set<number>();
  const box = $("#tParts");
  const at = $input("#tAt");
  const go = $button("#tGo");

  const payload = () =>
    (draft?.parts ?? []).map((part) => ({ itemId: part.itemId, text: part.text }));

  const updateGo = () => {
    if (!draft) {
      return;
    }
    const total = draft.parts.length;
    const invalid =
      draft.parts.some(
        (part) => xLength(part.text) > app.captionMax || (!part.itemId && !part.text.trim()),
      ) || !(draft.parts[0]?.text ?? "").trim();
    const slot = slots.value();
    go.disabled = !total || invalid || (when === "at" && !at.value) || (when === "auto" && !slot);
    if (when === "at" && at.value) {
      go.textContent = `Schedule ${total} posts for ${fmtTime(new Date(at.value).toISOString(), app.tz)}`;
    } else if (when === "auto") {
      go.textContent = slot ? `Schedule ${total} posts for ${fmtTime(slot, app.tz)}` : "Schedule";
    } else {
      go.textContent = `Post thread now (${total})`;
    }
  };

  const count = (index: number) => {
    const label = box.querySelector(`[data-c="${index}"]`);
    const part = draft?.parts[index];
    if (!label || !part) {
      return;
    }
    const length = xLength(part.text.trim());
    label.innerHTML = `${part.num === null || part.num === undefined ? "Text" : `#${esc(part.num)}`} · <span class="${length > app.captionMax ? "over" : ""}">${length} / ${app.captionMax}</span>`;
    updateGo();
  };

  const save = async (current: Draft, parts: ReturnType<typeof payload>, title: string) => {
    try {
      await app.api("/api/thread", { action: "save", id: current.threadId, parts, title });
      if (draft === current && !dirty) {
        $("#tSaved").textContent = "Saved";
      }
      current.card.title = title;
      current.card.parts = current.parts.map((part) => ({ ...part }));
    } catch (error) {
      dirty = true;
      if (draft === current) {
        $("#tSaved").textContent = "Not saved";
      }
      app.toast(errorText(error));
      throw error;
    }
  };

  /** Save pending edits now; resolves when the save in flight (if any) is done, rejects when it failed. */
  const flush = async () => {
    clearTimeout(saveTimer);
    if (!draft || !dirty) {
      await saving;
      return;
    }
    dirty = false;
    const current = draft;
    const parts = payload();
    const title = $input("#tTitle").value.trim() || current.title;
    saving = save(current, parts, title);
    await saving;
  };

  /** A save that fails already says so ("Not saved" and a toast) and stays dirty for the next try. */
  const flushQuietly = async () => {
    try {
      await flush();
    } catch {
      // shown in the sheet; the next edit or close tries again
    }
  };

  const touch = (now = false) => {
    dirty = true;
    $("#tSaved").textContent = "Saving…";
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(
      () => {
        void flushQuietly();
      },
      now ? 0 : 700,
    );
  };

  const draw = () => {
    if (!draft) {
      return;
    }
    for (const video of box.querySelectorAll("video")) {
      video.pause();
    }
    const total = draft.parts.length;
    box.innerHTML = `${draft.parts.map((part, index) => partHtml(part, index, total)).join("")}<div class="tadd"><button type="button" id="tAddText">+ Text post</button><button type="button" id="tAddPiece">+ Piece</button></div>
      <div class="tlinks"><button type="button" id="tAsk">Ask your agent to change it</button><button type="button" id="tSplit">Delete thread</button></div>`;
    typed.clear();
    for (const area of $$<HTMLTextAreaElement>("textarea", box)) {
      autosize(area);
    }
    for (const [index] of draft.parts.entries()) {
      count(index);
    }
    updateGo();
  };

  const move = (index: number, by: number) => {
    if (!draft) {
      return;
    }
    const [part] = draft.parts.splice(index, 1);
    if (part) {
      draft.parts.splice(index + by, 0, part);
    }
    touch(true);
    draw();
  };

  /** Fetch the next free slot, then show it. */
  const showSlot = async () => {
    await slots.fetch();
    slots.line($("#tSlot"), when, at);
    updateGo();
  };

  const setWhen = (next: When) => {
    when = next;
    for (const button of $$("#tWhen button")) {
      button.classList.toggle("on", button.dataset.w === next);
    }
    at.hidden = next !== "at";
    if (next === "at" && !at.value) {
      at.value = nextHourLocal();
    }
    if (next === "auto") {
      void showSlot();
    }
    slots.line($("#tSlot"), next, at);
    updateGo();
  };

  const openThread = (card: Card) => {
    app.closeSheet(true);
    draft = {
      card,
      id: card.id,
      parts: card.parts.map((part) => ({ ...part })),
      threadId: card.threadId,
      title: card.title,
    };
    dirty = false;
    $input("#tTitle").value = draft.title;
    $("#tSaved").textContent = "";
    at.value = "";
    setWhen("auto");
    app.openSheet("#shThread");
    draw();
  };

  let pickList: Card[] = [];

  const openPick = async () => {
    try {
      await flush();
    } catch {
      return;
    }
    let fresh: Card[] = [];
    try {
      const feed = await app.api<{ items: Card[] }>("/api/feed");
      fresh = feed.items.map(asCard);
    } catch (error) {
      app.toast(errorText(error));
      return;
    }
    const have = new Set(draft?.parts.map((part) => part.itemId));
    const list = fresh.filter((item) => !item.thread && !have.has(item.id));
    $("#pickList").innerHTML = list.length
      ? list
          .map(
            (item, index) =>
              `<div class="row">${item.thumb ? `<img src="${esc(item.thumb)}" alt="">` : '<div class="ic">#</div>'}<div class="b"><div class="t">${esc(item.caption || item.title)}</div><div class="s">#${esc(item.num ?? "")}</div></div><button class="a" type="button" data-i="${index}">Add</button></div>`,
          )
          .join("")
      : '<div class="sec">No other cards in the feed</div>';
    $("#pickList").dataset.ids = JSON.stringify(list.map((item) => item.id));
    pickList = list;
    $("#shPick").classList.add("on");
  };

  app.listen(box, "input", (event) => {
    if (!(event.target instanceof HTMLTextAreaElement) || !draft) {
      return;
    }
    const index = Number(event.target.dataset.i);
    const part = draft.parts[index];
    if (part) {
      part.text = event.target.value;
      typed.add(index);
      autosize(event.target);
      count(index);
      touch();
    }
  });

  const removePart = (current: Draft, index: number) => {
    const [removed] = current.parts.splice(index, 1);
    touch(true);
    draw();
    app.toast(
      removed?.num === null || removed?.num === undefined
        ? "Removed"
        : `#${removed.num} is back in the feed`,
    );
  };

  const applyChip = (current: Draft, button: HTMLElement) => {
    const index = Number(button.dataset.i);
    const area = box.querySelector<HTMLTextAreaElement>(`textarea[data-i="${index}"]`);
    const part = current.parts[index];
    if (area && part) {
      slots.useOption(area, button.textContent ?? "", typed.has(index));
      part.text = area.value;
      autosize(area);
      count(index);
      touch();
    }
  };

  const addText = (current: Draft) => {
    current.parts.push({ itemId: null, text: "" });
    draw();
    $$<HTMLTextAreaElement>("textarea", box).at(-1)?.focus();
  };

  const askAgent = (current: Draft) => {
    const { card } = current;
    void flushQuietly();
    $("#shThread").classList.remove("on");
    app.sheet = null;
    openEdit(card);
  };

  const deleteThread = (current: Draft) => {
    void attempt(app, async () => {
      await flush();
      await app.api("/api/thread", { action: "split", id: current.threadId });
      draft = null;
      app.closeSheet(true);
      app.toast("Thread deleted. The pieces are still in your feed");
      await app.view.load();
    });
  };

  /** A tap on a video tile plays it (pausing the others) or pauses it. */
  const toggleVideo = (tile: HTMLElement) => {
    const video = tile.querySelector("video");
    if (video?.paused) {
      for (const other of box.querySelectorAll("video")) {
        if (other !== video) {
          other.pause();
          other.parentElement?.classList.remove("on");
        }
      }
      void playVideo(video);
      tile.classList.add("on");
    } else {
      video?.pause();
      tile.classList.remove("on");
    }
    for (const area of $$<HTMLTextAreaElement>("textarea", box)) {
      autosize(area);
    }
  };

  /** Run the thread-sheet button that was tapped; false when the button is not one of them. */
  const buttonAction = (current: Draft, button: HTMLElement) => {
    const { dn, rm, up } = button.dataset;
    if (up !== undefined) {
      move(Number(up), -1);
    } else if (dn !== undefined) {
      move(Number(dn), 1);
    } else if (rm !== undefined) {
      removePart(current, Number(rm));
    } else if (button.classList.contains("chip")) {
      applyChip(current, button);
    } else if (button.id === "tAddText") {
      addText(current);
    } else if (button.id === "tAddPiece") {
      void openPick();
    } else if (button.id === "tAsk") {
      askAgent(current);
    } else if (button.id === "tSplit") {
      deleteThread(current);
    } else {
      return false;
    }
    return true;
  };

  app.listen(box, "click", (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || !draft) {
      return;
    }
    const button = target.closest<HTMLElement>("button");
    const tile = target.closest<HTMLElement>(".tm[data-v]");
    if (button && buttonAction(draft, button)) {
      return;
    }
    if (tile) {
      toggleVideo(tile);
    }
  });
  for (const button of $$("#tWhen button")) {
    app.listen(button, "click", () => {
      setWhen(toWhen(button.dataset.w));
    });
  }
  app.listen(at, "input", () => {
    slots.line($("#tSlot"), when, at);
    updateGo();
  });
  app.listen($input("#tTitle"), "input", () => {
    touch();
  });
  app.listen($("#tClose"), "click", () => {
    const current = draft;
    void (async () => {
      await flush()?.catch(() => null);
      draft = null;
      box.innerHTML = "";
      app.closeSheet(true);
      app.view.snapBack();
      if (current && app.items.findIndex((item) => item.id === current.id) === app.idx) {
        app.view.render();
      }
      if (app.wantMerge) {
        app.view.mergeLatest();
      }
    })();
  });

  /** Undo a thread post until its first part is handed to X; a thread partly up stops instead. */
  const undoThreadPost = (card: Card) => {
    void attempt(app, async () => {
      const result = await app.api<{ of?: number; stopped?: boolean; up?: number }>("/api/thread", {
        action: "undopost",
        id: card.threadId,
      });
      if (result.stopped) {
        app.toast(
          `Stopped: ${result.up} of ${result.of} posts are up. Retry in Activity finishes the rest.`,
          null,
          6000,
        );
        app.view.refreshDot();
        return;
      }
      app.handled.delete(card.id);
      for (const part of card.parts) {
        if (part.itemId) {
          app.handled.delete(part.itemId);
        }
      }
      await app.view.load();
      const back = app.items.find((item) => item.threadId === card.threadId);
      if (back) {
        openThread(back);
      }
      app.toast("Stopped. Back to your draft");
      app.view.refreshDot();
    });
  };

  app.listen(go, "click", () => {
    const current = draft;
    if (!current) {
      return;
    }
    go.disabled = true;
    const scheduleAt = when === "at" ? new Date(at.value).toISOString() : null;
    void attemptThen(
      app,
      async () => {
        clearTimeout(saveTimer);
        await saving?.catch(() => null);
        dirty = false;
        const result = await app.api<{ requestId: string; runAt: string; when: When }>(
          "/api/thread",
          {
            action: "post",
            id: current.threadId,
            parts: payload(),
            scheduleAt,
            title: $input("#tTitle").value.trim() || current.title,
            when,
          },
        );
        const index = app.items.findIndex((item) => item.id === current.id);
        if (index !== -1) {
          app.handled.set(current.id, Date.now());
          app.items.splice(index, 1);
          if (index < app.idx) {
            app.idx -= 1;
          }
        }
        for (const part of current.parts) {
          if (part.itemId) {
            app.handled.set(part.itemId, Date.now());
          }
        }
        draft = null;
        box.innerHTML = "";
        app.closeSheet(true);
        app.view.render();
        slots.reset();
        const undo = () => {
          undoThreadPost(current.card);
        };
        if (result.when === "now") {
          const seconds = Math.max(
            1,
            Math.round((new Date(result.runAt).getTime() - Date.now()) / 1000),
          );
          app.toast(`Posting ${current.parts.length} posts in ${seconds} s`, undo, 90_000);
        } else {
          app.toast(`Scheduled ${fmtTime(result.runAt, app.tz)}`, undo, 8000);
        }
        app.view.refreshDot();
      },
      updateGo,
    );
  });

  app.listen($("#pickList"), "click", (event) => {
    const button =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>("button[data-i]")
        : null;
    const item = button ? pickList[Number(button.dataset.i)] : undefined;
    if (!item || !draft) {
      return;
    }
    draft.parts.push({
      alts: item.alts,
      aspect: item.aspect,
      itemId: item.id,
      kind: item.kind,
      media: item.media,
      num: item.num,
      text: item.caption,
      thumb: item.thumb,
    });
    $("#shPick").classList.remove("on");
    touch(true);
    draw();
  });
  app.listen($("#pickClose"), "click", () => {
    $("#shPick").classList.remove("on");
  });

  // ---- make a thread from the pieces you tick: this card first, its batch-mates next, then the rest of the feed ----
  const updateMake = () => {
    const ticked = make?.on.size ?? 0;
    $("#makeGo").textContent = ticked ? `Make thread (${ticked})` : "Pick a piece";
    $button("#makeGo").disabled = !ticked;
  };
  const makeThread = async (card: Card) => {
    let fresh = app.items;
    try {
      const feed = await app.api<{ items: Card[] }>("/api/feed");
      fresh = feed.items.map(asCard);
    } catch {
      // the local queue is good enough to pick from
    }
    const pool = fresh.filter((item) => !item.thread && item.id !== card.id);
    const sameBatch = pool
      .filter((item) => card.batch && item.batch === card.batch)
      .toSorted((left, right) => (left.num ?? 0) - (right.num ?? 0));
    const rest = pool.filter((item) => !(card.batch && item.batch === card.batch));
    const list = [card, ...sameBatch, ...rest];
    make = { list, on: new Set([card.id]) };
    $("#makeList").innerHTML = list
      .map(
        (item, index) =>
          `<label class="row mkrow">${item.thumb ? `<img src="${esc(item.thumb)}" alt="">` : '<div class="ic">#</div>'}<div class="b"><div class="t">${esc(item.caption || item.title)}</div><div class="s">#${esc(item.num ?? "")}${index && item.batch && item.batch === card.batch ? " · same batch" : ""}</div></div><input type="checkbox" data-i="${index}"${index === 0 ? " checked" : ""}></label>`,
      )
      .join("");
    updateMake();
    app.openSheet("#shMake");
  };
  app.listen($("#makeList"), "change", (event) => {
    if (!(event.target instanceof HTMLInputElement) || !make) {
      return;
    }
    const item = make.list[Number(event.target.dataset.i)];
    if (item) {
      if (event.target.checked) {
        make.on.add(item.id);
      } else {
        make.on.delete(item.id);
      }
    }
    updateMake();
  });
  app.listen($("#makeClose"), "click", () => {
    app.closeSheet();
  });
  app.listen($("#makeGo"), "click", () => {
    const current = make;
    if (!current?.on.size) {
      return;
    }
    const ids = current.list.filter((item) => current.on.has(item.id)).map((item) => item.id);
    $button("#makeGo").disabled = true;
    void attemptThen(
      app,
      async () => {
        const result = await app.api<{ thread: Card }>("/api/thread", {
          action: "make",
          itemId: ids[0],
          itemIds: ids,
        });
        app.closeSheet();
        await app.view.load();
        openThread(asCard(result.thread));
      },
      updateMake,
    );
  });

  return {
    makeThread: (card: Card) => {
      void makeThread(card);
    },
    openThread,
  };
};
