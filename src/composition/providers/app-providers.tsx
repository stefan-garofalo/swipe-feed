"use client";
// Root providers for every page: tooltips (one shared delay) and the toast stack. Toasts drop in from the top, under
// the status bar and the top bar: at the bottom they would cover the thumb bar, a sheet's main button and the part of
// the card the thumb swipes.
import type { ReactNode } from "react";
import { Toaster } from "@/ui/sonner";
import { TooltipProvider } from "@/ui/tooltip";

export const AppProviders = ({ children }: { readonly children: ReactNode }) => (
  <TooltipProvider delayDuration={300}>
    {children}
    <Toaster
      mobileOffset={{ top: "calc(3.5rem + env(safe-area-inset-top, 0px))" }}
      offset={{ top: "1rem" }}
      position="top-center"
      theme="dark"
    />
  </TooltipProvider>
);
