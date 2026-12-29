/**
 * The + tab tapped while Add recon is already open. The tab bar lives in the
 * layout and knows nothing about the form, so it says so with a window event.
 */
const EVENT = "wr:add-recon-tap";

export function announceAddTap(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** Listen for it; returns the unsubscribe. */
export function onAddTap(handler: () => void): () => void {
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
