"use client";
// Root providers for every page: tooltips (one shared delay) and the toast stack. Toasts drop in from the top, under
// the status bar and the top bar: at the bottom they would cover the thumb bar, a sheet's main button and the part of
// the card the thumb swipes. They follow the visible band when iOS pans the page for the keyboard, or they would slide
// up over a sheet's top buttons.
import type { ReactNode } from "react";
import { useKeyboardFrame } from "@/modules/device";
import { Toaster } from "@/ui/sonner";
import { TooltipProvider } from "@/ui/tooltip";

export const AppProviders = ({ children }: { readonly children: ReactNode }) => {
  const { offsetTop } = useKeyboardFrame();
  return (
    <TooltipProvider delayDuration={300}>
      {children}
      <Toaster
        mobileOffset={{ top: `calc(3.5rem + env(safe-area-inset-top, 0px) + ${offsetTop}px)` }}
        offset={{ top: "1rem" }}
        position="top-center"
        theme="dark"
      />
    </TooltipProvider>
  );
};
