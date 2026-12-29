"use client";

import { useSyncExternalStore } from "react";

import { captureClient, type SignInSource } from "@/lib/analytics/posthog";

/**
 * Opens the sign-in overlay (`components/auth/sign-in-dialog.tsx`) from anywhere
 * in the app, so asking a guest to sign in no longer takes them off the page
 * they were on. A module store rather than context: the callers (a heart on a
 * map card, the bottom nav, the welcome popup) share no parent below the layout.
 *
 * `/login` still exists as a full page for the cases with no page to sit over:
 * server redirects, typed links, and the vendor flow.
 */
type Request = {
  /** Where sign-in lands. Null keeps whatever an earlier send already stored. */
  returnTo: string | null;
};

let request: Request | null = null;
let hosts = 0;
const listeners = new Set<() => void>();

function set(next: Request | null) {
  request = next;
  for (const l of listeners) l();
}

export function currentPath(): string {
  return window.location.pathname + window.location.search;
}

export function openSignIn({
  returnTo = currentPath(),
  source,
}: {
  returnTo?: string | null;
  source: SignInSource;
}) {
  // Screens outside the (app) layout do not mount the overlay.
  if (hosts === 0) {
    window.location.assign(
      returnTo ? `/login?from=${encodeURIComponent(returnTo)}` : "/login",
    );
    return;
  }
  captureClient("sign_in_opened", { source });
  set({ returnTo });
}

export function closeSignIn() {
  if (request) set(null);
}

/** Called by the overlay itself while mounted. */
export function registerSignInHost(): () => void {
  hosts += 1;
  return () => {
    hosts -= 1;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSignInRequest(): Request | null {
  return useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
}

/** Whether a link click should be left to the browser (new tab, new window). */
export function isModifiedClick(e: React.MouseEvent): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}
