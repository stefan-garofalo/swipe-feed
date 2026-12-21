"use client";
// Full-screen guard for the iOS home-screen app. With viewport-fit=cover and a translucent status bar the web view
// covers the whole screen, but iOS can report a viewport shorter than it (after launch or a return from the
// background), which leaves a dead band under the bottom bar. Only when the page is drawn under the status bar (a top
// inset, so the web view is full screen) and the portrait viewport is shorter than the screen, the shell takes the
// screen's height through --app-h. `navigator.standalone` exists only in iOS home-screen apps.
import { useEffect } from "react";

const iosStandalone = () => "standalone" in navigator && navigator.standalone === true;

export const useFullScreenGuard = () => {
  useEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none";
    document.body.append(probe);
    const root = document.documentElement;
    const fit = () => {
      const short = window.screen.height - window.innerHeight;
      const fix =
        iosStandalone() &&
        window.matchMedia("(orientation: portrait)").matches &&
        window.innerWidth === window.screen.width &&
        probe.offsetHeight > 0 &&
        short > 0 &&
        short < 200;
      if (fix) {
        root.style.setProperty("--app-h", `${window.screen.height}px`);
        root.dataset.fullHeight = "";
      } else {
        root.style.removeProperty("--app-h");
        delete root.dataset.fullHeight;
      }
    };
    fit();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        fit();
      }
    };
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    window.addEventListener("pageshow", fit);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
      window.removeEventListener("pageshow", fit);
      document.removeEventListener("visibilitychange", onVisible);
      probe.remove();
      root.style.removeProperty("--app-h");
      delete root.dataset.fullHeight;
    };
  }, []);
};
