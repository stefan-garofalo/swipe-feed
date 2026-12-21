// The edit ("send back for regeneration") and batch sheets, with reference images straight from the phone to Blob.
import { upload } from "@vercel/blob/client";
import { attemptThen } from "./app";
import type { App } from "./app";
import { $, $button, $text, esc, newKey, settled } from "./dom";
import type { Card } from "./types";

interface Ref {
  busy: boolean;
  key: string | null;
  url: string;
}
type Box = "b" | "e";

/** Reference images waiting to go with an edit (e) or a batch (b) request. */
interface RefLists {
  b: Ref[];
  e: Ref[];
}

const EXT = new Map([
  ["image/gif", "gif"],
  ["image/heic", "heic"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

/** Phone photos are big: scale to 2400 px on the long side as JPEG before upload; small files and GIFs go as they are. */
const shrink = async (file: File): Promise<Blob> => {
  if (
    file.type === "image/gif" ||
    (file.size < 1.5e6 && /^image\/(?:jpeg|png|webp)$/u.test(file.type))
  ) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await settled<Blob>((resolve) => {
      canvas.toBlob(
        (blob) => {
          resolve(blob ?? file);
        },
        "image/jpeg",
        0.9,
      );
    });
  } catch {
    return file;
  }
};

const ADD_IMAGE =
  '<label class="addref"><input type="file" accept="image/*" multiple><span><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>Image</span></label>';

export const initCompose = (app: App) => {
  const refs: RefLists = { b: [], e: [] };
  let batchCount = 10;
  let editThread: Card | null = null;

  const draw = (box: Box) => {
    const container = $(`#${box}Refs`);
    const list = refs[box];
    container.innerHTML =
      list
        .map(
          (ref, index) =>
            `<div class="ref${ref.busy ? " busy" : ""}"><img src="${esc(ref.url)}" alt=""><button class="rm" type="button" data-i="${index}" aria-label="Remove">×</button></div>`,
        )
        .join("") + (list.length < 8 ? ADD_IMAGE : "");
    $button(box === "e" ? "#eGo" : "#bGo").disabled = list.some((ref) => ref.busy);
  };

  const add = async (box: Box, file: File) => {
    const ref: Ref = { busy: true, key: null, url: URL.createObjectURL(file) };
    refs[box].push(ref);
    draw(box);
    try {
      const blob = await shrink(file);
      const type = blob.type || file.type || "image/jpeg";
      const ext = EXT.get(type);
      if (!ext) {
        throw new Error("images only (jpeg, png, webp, gif, heic)");
      }
      const pathname = `refs/${new Date().toISOString().slice(0, 10)}/${newKey()}.${ext}`;
      const result = await upload(pathname, blob, {
        access: app.blobAccess,
        contentType: type,
        handleUploadUrl: "/api/upload",
      });
      ref.key = result.pathname;
      ref.busy = false;
    } catch (error) {
      refs[box] = refs[box].filter((item) => item !== ref);
      app.toast(error instanceof Error ? error.message : "Upload failed");
    }
    draw(box);
  };

  for (const box of ["e", "b"] as const) {
    const container = $(`#${box}Refs`);
    app.listen(container, "click", (event) => {
      const target =
        event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("button.rm") : null;
      if (target) {
        refs[box].splice(Number(target.dataset.i), 1);
        draw(box);
      }
    });
    app.listen(container, "change", (event) => {
      if (event.target instanceof HTMLInputElement) {
        const files = [...(event.target.files ?? [])].slice(0, 8 - refs[box].length);
        void Promise.all(
          files.map(async (file) => {
            await add(box, file);
          }),
        );
      }
    });
  }

  const keys = (box: Box) => refs[box].flatMap((ref) => (ref.key ? [ref.key] : []));
  const reset = (box: Box) => {
    refs[box] = [];
    draw(box);
  };

  /** Send the front card (or a thread) back for regeneration. `prefill` keeps the earlier guidance when retrying. */
  const openEdit = (thread: Card | null = null, prefill = "") => {
    const card = thread ?? app.items[app.idx];
    if (!card) {
      return;
    }
    editThread = thread;
    const box = $text("#eTxt");
    box.placeholder = card.thread
      ? "What should change across the thread?"
      : "e.g. make it a before/after diagram, shorter title, light background";
    box.value = prefill;
    reset("e");
    app.openSheet("#shEdit");
    app.timers.push(
      window.setTimeout(() => {
        box.focus({ preventScroll: true });
      }, 320),
    );
  };

  app.listen($("#eGo"), "click", () => {
    const card = editThread ?? app.items[app.idx];
    const note = $text("#eTxt").value.trim();
    const images = keys("e");
    if (!card || (!note && !images.length)) {
      return;
    }
    $button("#eGo").disabled = true;
    void attemptThen(
      app,
      async () => {
        if (card.thread) {
          await app.api("/api/thread", { action: "edit", id: card.threadId, images, note });
          editThread = null;
          app.closeSheet(true);
          app.view.snapBack();
          app.toast("Sent back for regeneration. The thread stays here.");
        } else {
          await app.api("/api/decide", { action: "edit", id: card.id, images, note });
          app.closeSheet(true);
          app.view.advance(1);
          app.toast("Sent back for regeneration", () => {
            app.actions.undoTo(card);
          });
        }
        app.view.refreshDot();
        reset("e");
      },
      () => {
        $button("#eGo").disabled = false;
      },
    );
  });

  const openBatch = () => {
    app.closeSheet();
    $text("#bTxt").value = "";
    reset("b");
    $("#bN").textContent = String(batchCount);
    app.openSheet("#shBatch");
  };
  app.listen($("#bMinus"), "click", () => {
    batchCount = Math.max(1, batchCount - (batchCount > 10 ? 5 : 1));
    $("#bN").textContent = String(batchCount);
  });
  app.listen($("#bPlus"), "click", () => {
    batchCount = Math.min(40, batchCount + (batchCount >= 10 ? 5 : 1));
    $("#bN").textContent = String(batchCount);
  });
  app.listen($("#bGo"), "click", () => {
    $button("#bGo").disabled = true;
    void attemptThen(
      app,
      async () => {
        await app.api("/api/batch", {
          count: batchCount,
          images: keys("b"),
          text: $text("#bTxt").value.trim(),
        });
        app.closeSheet();
        app.toast("Batch requested");
        app.view.refreshDot();
        reset("b");
      },
      () => {
        $button("#bGo").disabled = false;
      },
    );
  });
  app.listen($("#bBatch"), "click", openBatch);
  app.listen($("#bBatch2"), "click", openBatch);
  draw("e");
  draw("b");
  return { openEdit };
};
