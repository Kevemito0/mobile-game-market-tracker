import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** Back and forward return to where you were on that page; a new page starts at the top. Pages fill in after their
 *  data arrives, so the saved place is tried again until the page is tall enough or you scroll yourself. */
const seen = new Map<string, number>();
export function useScrollMemory() {
  const loc = useLocation(), how = useNavigationType();
  const last = useRef(loc.pathname);
  useEffect(() => { if ("scrollRestoration" in history) history.scrollRestoration = "manual"; }, []);
  // Before the browser reports the scroll position of the new, shorter page: otherwise that would be saved for the old one.
  useLayoutEffect(() => {
    const samePage = last.current === loc.pathname, key = loc.key;
    last.current = loc.pathname;
    let restoring = false, timer = 0;
    const save = () => { if (!restoring) seen.set(key, window.scrollY); };
    const cancel = () => { restoring = false; };
    if (how === "POP") {
      const y = seen.get(key) ?? 0, until = Date.now() + 8000;
      const step = () => {
        if (!restoring) return;
        window.scrollTo(0, y);
        if (Math.abs(window.scrollY - y) <= 2 || Date.now() >= until) { restoring = false; return; }
        timer = window.setTimeout(step, 80);
      };
      restoring = true; step();
    } else if (!samePage) window.scrollTo(0, 0);
    window.addEventListener("scroll", save, { passive: true });
    window.addEventListener("wheel", cancel, { passive: true }); window.addEventListener("touchstart", cancel, { passive: true });
    return () => { restoring = false; clearTimeout(timer); window.removeEventListener("scroll", save); window.removeEventListener("wheel", cancel); window.removeEventListener("touchstart", cancel); };
  }, [loc.key]);
}
