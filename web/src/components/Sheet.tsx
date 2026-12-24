import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

/** A panel over the page: from the bottom on a phone, from the right on a computer. Uses the browser's own dialog,
 *  so focus stays inside, Escape closes it and the page behind does not scroll. */
export function Sheet({ title, onClose, children, full, label }: { title?: ReactNode; onClose: () => void; children: ReactNode; full?: boolean; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = before; if (d.open) d.close(); };
  }, []);
  return (
    <dialog ref={ref} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={`fixed m-0 border-line bg-panel p-0 text-fg ${full
        ? "inset-0 h-dvh w-full border-0 sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-[8vh] sm:h-auto sm:max-h-[80vh] sm:w-[40rem] sm:-translate-x-1/2 sm:rounded-2xl sm:border"
        : "inset-x-0 bottom-0 top-auto max-h-[88dvh] w-full rounded-t-2xl border-t md:inset-y-0 md:left-auto md:right-0 md:h-dvh md:max-h-none md:w-[27rem] md:rounded-none md:border-l md:border-t-0"} open:flex open:flex-col`}>
      {title !== undefined && (
        <div className="flex items-center justify-between gap-2 border-b border-line py-2 pl-4 pr-2">
          <h2 className="min-w-0 font-semibold">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>{children}</div>
    </dialog>
  );
}
