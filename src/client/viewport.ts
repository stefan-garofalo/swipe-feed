// Full-screen guard for the iOS home-screen app. With viewport-fit=cover and a black-translucent status bar the web view
// covers the whole screen, but iOS can report a viewport shorter than it (after launch or a return from the
// background), which leaves a dead band under the action bar. Only when the page is drawn under the status bar (top
// inset > 0, so the web view is full screen) and the portrait viewport is shorter than the screen, size the shell to
// the screen. navigator.standalone exists only in iOS home-screen apps.
import { iosStandalone } from "./dom";

export const guardFullScreen = (signal: AbortSignal) => {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none";
  document.body.append(probe);
  const root = document.documentElement;
  const fit = () => {
    const short = screen.height - window.innerHeight;
    const standalone = iosStandalone();
    const fix =
      standalone &&
      matchMedia("(orientation: portrait)").matches &&
      window.innerWidth === screen.width &&
      probe.offsetHeight > 0 &&
      short > 0 &&
      short < 200;
    root.classList.toggle("ios-fullh", fix);
    if (fix) {
      root.style.setProperty("--app-h", `${screen.height}px`);
    } else {
      root.style.removeProperty("--app-h");
    }
  };
  fit();
  for (const type of ["resize", "orientationchange", "pageshow"]) {
    window.addEventListener(type, fit, { signal });
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) {
        fit();
      }
    },
    { signal },
  );
  return () => {
    probe.remove();
    root.classList.remove("ios-fullh");
    root.style.removeProperty("--app-h");
  };
};
