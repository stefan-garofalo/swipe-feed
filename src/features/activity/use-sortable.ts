"use client";
// Drag a scheduled post by its handle into a new place. The lifted row follows the finger; the others make room as it
// passes their middle. Times stay where they are; the posts move between them (the server hands the same set of times
// out in the new order). Live updates do not reorder the list under the finger: the dragged order wins until release.
import { useRef, useState } from "react";
import { haptic } from "@/modules/device";
import { capturePointer } from "@/modules/gestures";

interface Slot {
  readonly height: number;
  readonly id: string;
  readonly top: number;
}

interface Drag {
  readonly id: string;
  /** The order under the finger right now. */
  order: readonly string[];
  readonly pointer: number;
  readonly slots: readonly Slot[];
  readonly startY: number;
}

const moved = (order: readonly string[], id: string, to: number) => {
  const rest = order.filter((item) => item !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
};

/** Where the lifted row's middle lands among the others' middles. */
const indexAt = (slots: readonly Slot[], id: string, middle: number) => {
  const others = slots.filter((slot) => slot.id !== id);
  return others.filter((slot) => slot.top + slot.height / 2 < middle).length;
};

/** The top of the lifted row's place in `current`, from the rows' sizes at the start of the drag. */
const slotTop = (current: readonly string[], id: string, slots: readonly Slot[]) => {
  const first = slots[0]?.top ?? 0;
  const gap = slots.length > 1 ? (slots[1]?.top ?? 0) - first - (slots[0]?.height ?? 0) : 0;
  let top = first;
  for (const item of current) {
    if (item === id) {
      return top;
    }
    top += (slots.find((slot) => slot.id === item)?.height ?? 0) + gap;
  }
  return top;
};

export const useSortable = (
  ids: readonly string[],
  onReorder: (ids: readonly string[]) => void,
) => {
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const [lift, setLift] = useState<{ readonly id: string; readonly y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());

  // After release the new order shows until the server's order arrives (any change of the ids' order).
  const [pending, setPending] = useState<{
    readonly from: string;
    readonly order: readonly string[];
  } | null>(null);
  if (pending !== null && pending.from !== ids.join(",")) {
    setPending(null);
  }
  const shown = order ?? pending?.order ?? ids;

  const register = (id: string) => (element: HTMLElement | null) => {
    if (element === null) {
      rows.current.delete(id);
    } else {
      rows.current.set(id, element);
    }
  };

  const grab = (id: string) => (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    capturePointer(event.currentTarget, event.pointerId);
    const slots = ids.map((item) => {
      const box = rows.current.get(item)?.getBoundingClientRect();
      return { height: box?.height ?? 0, id: item, top: box?.top ?? 0 };
    });
    drag.current = { id, order: ids, pointer: event.pointerId, slots, startY: event.clientY };
    setOrder(ids);
    setLift({ id, y: 0 });
    haptic("light");
    const handle = event.currentTarget;
    const onMove = (move: PointerEvent) => {
      const { current } = drag;
      if (current?.pointer !== move.pointerId) {
        return;
      }
      const origin = current.slots.find((slot) => slot.id === id);
      const delta = move.clientY - current.startY;
      const middle = (origin?.top ?? 0) + (origin?.height ?? 0) / 2 + delta;
      const next = moved(ids, id, indexAt(current.slots, id, middle));
      setOrder((previous) => {
        if (previous !== null && previous.join(",") !== next.join(",")) {
          haptic("light");
        }
        return next;
      });
      // The row's layout moved with its new place; the transform carries it the rest of the way to the finger.
      const placed = slotTop(next, id, current.slots);
      setLift({ id, y: (origin?.top ?? 0) + delta - placed });
    };
    const onEnd = (end: PointerEvent) => {
      const { current } = drag;
      if (current?.pointer !== end.pointerId) {
        return;
      }
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      drag.current = null;
      setLift(null);
      setOrder((final) => {
        if (final !== null && final.join(",") !== ids.join(",")) {
          onReorder(final);
        }
        return null;
      });
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  return { grab, lift, register, shown };
};
