/** Give the entry control time to be read while the page is actually visible. */
export const VISITOR_DISCLOSURE_MS = 3000;

type PageEvents = Pick<EventTarget, "addEventListener" | "removeEventListener">;
type Clock = PageEvents & {
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
};

export function afterVisitorDisclosure(
  doc: PageEvents & Pick<Document, "visibilityState">,
  win: Clock,
  onDisclosed: () => void,
): () => void {
  let frame = 0;
  let timer = 0;
  let done = false;
  const pause = () => {
    win.cancelAnimationFrame(frame);
    win.clearTimeout(timer);
    frame = 0;
    timer = 0;
  };
  const begin = () => {
    pause();
    if (done || doc.visibilityState !== "visible") return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      timer = win.setTimeout(() => {
        timer = 0;
        if (done || doc.visibilityState !== "visible") return;
        done = true;
        onDisclosed();
      }, VISITOR_DISCLOSURE_MS);
    });
  };
  const visibility = () => doc.visibilityState === "visible" ? begin() : pause();
  doc.addEventListener("visibilitychange", visibility);
  win.addEventListener("pagehide", pause);
  win.addEventListener("pageshow", begin);
  begin();
  return () => {
    done = true;
    pause();
    doc.removeEventListener("visibilitychange", visibility);
    win.removeEventListener("pagehide", pause);
    win.removeEventListener("pageshow", begin);
  };
}
