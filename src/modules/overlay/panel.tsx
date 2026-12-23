"use client";
// One overlay that is a bottom drawer on phones (vaul: drag down to dismiss, springy, keeps the focused input above the
// keyboard) and a side sheet on wide screens. The header holds the title and an optional action; the body scrolls on
// its own without chaining to the page; the footer sits above the home indicator. Cap the drawer to the visual
// viewport so regenerate / batch sheets cannot paint a black band above the iOS keyboard.
import type { ReactNode } from "react";
import { useKeyboardFrame, useWide } from "@/modules/device";
import {
  Drawer,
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
import { cn } from "@/ui/utils";

export interface PanelProps {
  readonly children: ReactNode;
  /** Shown to screen readers when no visible description fits. */
  readonly description: string;
  readonly footer?: ReactNode;
  /** Next to the title (a save state, a Done button). */
  readonly headerAction?: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  /** "fit" grows with its content; "tall" fills the screen below the status bar (editors, long lists). */
  readonly size?: "fit" | "tall";
  readonly testId: string;
  readonly title: ReactNode;
}

/**
 * Phones scroll the drawer body natively: momentum, rubber-banding and vaul's drag-to-dismiss (which reads the native
 * scroll position) all depend on it, and ScrollArea's custom viewport would get in their way. Wide screens use the
 * ScrollArea for long lists in the side sheet (a thin, theme-matched scrollbar).
 */
const BODY = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2";

export const Panel = ({
  children,
  description,
  footer,
  headerAction,
  onOpenChange,
  open,
  size = "fit",
  testId,
  title,
}: PanelProps) => {
  const wide = useWide();
  const frame = useKeyboardFrame();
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
  // When the keyboard is open, cap to the visible band (vaul still lifts via bottom). Prefer visibleHeight over
  // 100dvh so the drawer cannot extend into the covered region and flash a black strip.
  const keyboardOpen = frame.inset > 0 && frame.visibleHeight > 0;
  const visibleCap = keyboardOpen ? `${frame.visibleHeight}px` : undefined;
  return (
    <Drawer onOpenChange={onOpenChange} open={open} repositionInputs>
      <DrawerContent
        className={cn(
          "data-[vaul-drawer-direction=bottom]:max-h-[calc(100dvh-env(safe-area-inset-top,0px)-0.75rem)]",
          size === "tall" && "h-[calc(100dvh-env(safe-area-inset-top,0px)-0.75rem)]",
        )}
        data-testid={testId}
        style={visibleCap === undefined ? undefined : { maxHeight: visibleCap }}
      >
        <DrawerHeader className="flex-row items-center gap-3 text-left">
          <DrawerTitle className="min-w-0 flex-1 truncate text-lg">{title}</DrawerTitle>
          {headerAction}
          <DrawerDescription className="sr-only">{description}</DrawerDescription>
        </DrawerHeader>
        <div className={BODY}>{children}</div>
        {footer === undefined ? (
          <div className="h-[env(safe-area-inset-bottom,0px)] shrink-0" />
        ) : (
          <DrawerFooter
            className={cn(
              // Drop home-indicator padding while the keyboard covers it — otherwise a dead strip sits above the keys.
              keyboardOpen ? "pb-4" : "pb-[calc(1rem+env(safe-area-inset-bottom,0px))]",
            )}
          >
            {footer}
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  );
};
