"use client";
// One overlay that is a full-screen sheet on phones (vaul: slides up, drag down to dismiss) and a side sheet on wide
// screens. The header holds the title and an optional action; the body scrolls on its own without chaining to the
// page. On phones the sheet is pinned to the visible band, so the footer sits above the home indicator or the
// keyboard, and it has the page's own background, so a strip iOS leaves unpainted under the page does not show.
import { XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { PointerEvent, ReactNode } from "react";
import { useKeyboardFrame, useWide, visualViewportPinStyle } from "@/modules/device";
import { Button } from "@/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/ui/drawer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/ui/sheet";
import { ScrollArea } from "@/ui/scroll-area";

export interface PanelProps {
  readonly children: ReactNode;
  /** Shown to screen readers when no visible description fits. */
  readonly description: string;
  readonly footer?: ReactNode;
  /** Next to the title (a save state, a Done button). */
  readonly headerAction?: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly testId: string;
  readonly title: ReactNode;
}

/**
 * Phones scroll the drawer body natively: momentum, rubber-banding and vaul's drag-to-dismiss (which reads the native
 * scroll position) all depend on it, and ScrollArea's custom viewport would get in their way. Wide screens use the
 * ScrollArea for long lists in the side sheet (a thin, theme-matched scrollbar).
 */
const BODY = "min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-py-3 px-4 pt-1 pb-3";

/** A press on a footer button keeps the field focused: a closing keyboard would move the button from under the tap. */
const holdFocus = (event: PointerEvent<HTMLElement>) => {
  if (event.target instanceof Element && event.target.closest("button") !== null) {
    event.preventDefault();
  }
};

export const Panel = ({
  children,
  description,
  footer,
  headerAction,
  onOpenChange,
  open,
  testId,
  title,
}: PanelProps) => {
  const wide = useWide();
  const frame = useKeyboardFrame();
  const body = useRef<HTMLDivElement | null>(null);
  // The keyboard shrinks the body after the field took focus: scroll that field back into what is left, with the
  // buttons of its own small form (a skip reason, a post link) when they fit.
  useEffect(() => {
    const field = document.activeElement;
    if (frame.inset > 0 && field !== null && body.current?.contains(field) === true) {
      const form = field.closest("form") ?? field.closest("[data-slot=field]");
      form?.scrollIntoView({ block: "nearest" });
      field.scrollIntoView({ block: "nearest" });
    }
  }, [frame.inset]);
  if (wide) {
    return (
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent className="w-full gap-0 sm:max-w-md" data-testid={testId} side="right">
          <SheetHeader className="flex-row items-center gap-3 pr-12">
            <SheetTitle className="min-w-0 flex-1 truncate">{title}</SheetTitle>
            {headerAction}
            <SheetDescription className="sr-only">{description}</SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1 overflow-hidden" data-testid={`${testId}-scroll`}>
            <div className="px-4 pb-2">{children}</div>
          </ScrollArea>
          {footer !== undefined && <SheetFooter>{footer}</SheetFooter>}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    // vaul's own keyboard handling (repositionInputs) ignores visualViewport.offsetTop and would fight the pin.
    <Drawer onOpenChange={onOpenChange} open={open} repositionInputs={false}>
      <DrawerContent
        className="bg-background data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:max-h-none data-[vaul-drawer-direction=bottom]:rounded-none data-[vaul-drawer-direction=bottom]:border-t-0"
        data-testid={testId}
        style={visualViewportPinStyle(frame)}
      >
        <DrawerHeader className="shrink-0 flex-row items-center gap-3 py-2 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left">
          <DrawerTitle className="min-w-0 flex-1 truncate text-lg">{title}</DrawerTitle>
          {headerAction}
          <DrawerDescription className="sr-only">{description}</DrawerDescription>
          <DrawerClose asChild>
            <Button
              aria-label="Close"
              className="-mr-2 size-11 rounded-full"
              data-testid={`${testId}-close`}
              size="icon-lg"
              variant="ghost"
            >
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div className={BODY} ref={body}>
          {children}
        </div>
        {footer !== undefined && (
          <DrawerFooter className="shrink-0" onPointerDown={holdFocus}>
            {footer}
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  );
};
