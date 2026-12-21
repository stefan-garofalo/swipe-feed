// Skipped cards, Restore, and the optional rejection reason (open until the agent settles it).
import { attempt, attemptThen } from "./app";
import type { App } from "./app";
import { $, $button, $text, ago, errorText, esc } from "./dom";
import { asCard } from "./types";
import type { Card, Rejection } from "./types";

export const rejectionHtml = (rejection: Rejection | null | undefined) => {
  if (!rejection) {
    return "";
  }
  const note =
    rejection.status === "settled" && rejection.settlementNote
      ? `<div class="sn">${esc(rejection.settlementNote)}</div>`
      : "";
  return `<div class="rej"><span class="rst ${esc(rejection.status)}">${esc(rejection.status)}</span>${esc(rejection.reason)}</div>${note}`;
};

const rowHtml = (card: Card, index: number) => {
  const reason =
    rejectionHtml(card.rejection) || (card.restored ? "" : '<div class="s">No reason yet</div>');
  const pic = card.thumb ? `<img src="${esc(card.thumb)}" alt="">` : '<div class="ic">#</div>';
  const where = card.restored ? "Back in the feed" : `skipped ${ago(card.skippedAt)}`;
  const reasonButton = card.restored
    ? ""
    : `<button class="a" type="button" data-r="${index}">${card.rejection ? "Edit reason" : "Add reason"}</button>`;
  return `<div class="row">${pic}<div class="b"><div class="t">${esc(card.caption || card.title)}</div>
      <div class="s">#${esc(card.num ?? "")} · ${where}</div>${reason}</div>
      <div class="acts">${reasonButton}<button class="a" type="button" data-i="${index}"${card.restored ? " disabled" : ""}>${card.restored ? "Restored" : "Restore"}</button></div></div>`;
};

export const initSkipped = (app: App) => {
  let skipped: Card[] = [];
  let total = 0;
  let rejectFor: Card | null = null;
  let backToList = false;
  const bar = $("#rejectBar");

  const hideBar = () => {
    bar.hidden = true;
    rejectFor = null;
    $text("#rbTxt").value = "";
  };
  /** After a skip: a non-blocking bar asks why. Swiping goes on; tap the field when ready. */
  const showBar = (card: Card) => {
    rejectFor = card;
    backToList = false;
    $text("#rbTxt").value = "";
    bar.hidden = false;
  };

  const draw = () => {
    const more =
      skipped.length < total
        ? '<button class="pill more2" type="button" id="skipMore">Show more</button>'
        : "";
    $("#skipList").innerHTML = skipped.length
      ? `<div class="sec">${total} skipped · newest first</div>${skipped.map(rowHtml).join("")}${more}`
      : '<div class="sec">Nothing skipped</div>';
  };

  const load = async (more = false) => {
    if (!more) {
      app.closeSheet();
      skipped = [];
      app.openSheet("#shSkip");
      $("#skipList").innerHTML = '<div class="sec">Loading…</div>';
    }
    try {
      const page = await app.api<{ items: Card[]; total: number }>(
        `/api/skipped?offset=${skipped.length}`,
      );
      skipped.push(...page.items.map(asCard));
      ({ total } = page);
      draw();
    } catch (error) {
      $("#skipList").innerHTML = `<div class="sec">${esc(errorText(error))}</div>`;
    }
  };

  const restore = (card: Card, button: HTMLButtonElement) => {
    if (card.restored) {
      return;
    }
    button.disabled = true;
    void attempt(app, async () => {
      const result = await app.api<{ item?: Card }>("/api/restore", { id: card.id });
      card.restored = true;
      draw();
      // shows up as the current card right away
      const back = asCard({ ...card, ...result.item, deferred: null, regen: null });
      // it was hidden as "just skipped": let live updates keep it at the front
      app.handled.delete(back.id);
      app.items = app.items.filter((item) => item.id !== back.id);
      app.items.splice(app.idx, 0, back);
      app.view.render();
      app.toast(`#${card.num ?? ""} is back in the feed`);
    });
  };

  const dismissSheet = () => {
    app.closeSheet(true);
    rejectFor = null;
    if (backToList) {
      backToList = false;
      app.openSheet("#shSkip");
      draw();
    }
  };

  const openSheet = (card: Card) => {
    rejectFor = card;
    backToList = app.sheet === "#shSkip";
    bar.hidden = true;
    if (app.sheet === "#shSkip") {
      $("#shSkip").classList.remove("on");
      app.sheet = null;
      $("#scrim").classList.remove("on");
    }
    $text("#rejTxt").value = card.rejection?.reason ?? "";
    $("#rejHead").textContent = card.rejection?.reason ? "Edit reason" : "Why skip?";
    app.openSheet("#shReject");
    app.timers.push(
      window.setTimeout(() => {
        $text("#rejTxt").focus();
      }, 50),
    );
  };

  const save = (fromBar: boolean) => {
    const card = rejectFor;
    if (!card) {
      return;
    }
    const text = $text(fromBar ? "#rbTxt" : "#rejTxt").value.trim();
    if (!text) {
      if (fromBar) {
        hideBar();
      } else {
        dismissSheet();
      }
      return;
    }
    const button = $button(fromBar ? "#rbSave" : "#rejSave");
    button.disabled = true;
    void attemptThen(
      app,
      async () => {
        const result = await app.api<{ rejection: Rejection }>("/api/rejection", {
          itemId: card.id,
          reason: text,
        });
        card.rejection = result.rejection;
        const row = skipped.find((item) => item.id === card.id);
        if (row) {
          row.rejection = result.rejection;
        }
        if (fromBar) {
          hideBar();
        } else {
          dismissSheet();
        }
        app.toast("Reason saved · open until your agent settles it");
      },
      () => {
        button.disabled = false;
      },
    );
  };

  app.listen($("#skipList"), "click", (event) => {
    const button =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLButtonElement>("button")
        : null;
    if (!button) {
      return;
    }
    if (button.id === "skipMore") {
      button.disabled = true;
      void load(true);
      return;
    }
    const restoreCard =
      button.dataset.i === undefined ? undefined : skipped[Number(button.dataset.i)];
    const reasonCard =
      button.dataset.r === undefined ? undefined : skipped[Number(button.dataset.r)];
    if (restoreCard) {
      restore(restoreCard, button);
    } else if (reasonCard) {
      openSheet(reasonCard);
    }
  });
  app.listen($("#rbSkip"), "click", hideBar);
  app.listen($("#rbX"), "click", hideBar);
  app.listen($("#rbSave"), "click", () => {
    save(true);
  });
  app.listen($("#rejSkip"), "click", dismissSheet);
  app.listen($("#rejClose"), "click", dismissSheet);
  app.listen($("#rejSave"), "click", () => {
    save(false);
  });
  const open = () => {
    void load();
  };
  app.listen($("#bSkipped"), "click", open);
  app.listen($("#bSkipped2"), "click", open);

  return {
    hideBar,
    hideBarFor: (card: Card) => {
      if (rejectFor?.id === card.id) {
        hideBar();
      }
    },
    open,
    showBar,
  };
};
