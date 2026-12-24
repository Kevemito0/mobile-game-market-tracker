import { useSyncExternalStore } from "react";
import { Icon } from "./Icon";

const watch = (f: () => void) => { window.addEventListener("online", f); window.addEventListener("offline", f); return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); }; };
/** A page that was never opened stays on the old screen until the connection is back, so say why nothing happens. */
export function Offline() {
  const on = useSyncExternalStore(watch, () => navigator.onLine !== false);
  return <div role="status">{!on && <p className="flex items-center gap-2 border-b border-line bg-sunken px-4 py-2 text-sm font-medium"><Icon name="warning" className="h-4 w-4 shrink-0 text-warn" />No connection. What you see is from before; new pages open as soon as you are back online.</p>}</div>;
}
