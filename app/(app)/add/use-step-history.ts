"use client";

import * as React from "react";

/**
 * One browser history entry per step, so the phone's back button or swipe goes
 * back a step instead of leaving the form.
 *
 * Entries share the page's URL and are told apart by a marker in
 * `history.state` (Next keeps custom state and adds its own beside it). The
 * marker carries the form's session id: "Start over" begins a new session on
 * the current entry, which leaves the old session's entries underneath, and
 * stepping back onto one of those just keeps going.
 */
interface Marker {
  reconSession: string;
  reconStep: number;
}

export function readMarker(): Marker | null {
  const s = window.history.state as Partial<Marker> | null;
  return typeof s?.reconSession === "string" && typeof s.reconStep === "number"
    ? { reconSession: s.reconSession, reconStep: s.reconStep }
    : null;
}

/**
 * Make the current entry the first step of a session, then stack entries up to
 * `step` so back works from there. `url` replaces the address at the same time.
 */
export function startStepHistory(session: string, step: number, url?: string): void {
  window.history.replaceState({ reconSession: session, reconStep: 0 }, "", url);
  for (let i = 1; i <= step; i++) {
    window.history.pushState({ reconSession: session, reconStep: i }, "");
  }
}

export function useStepHistory({
  session,
  initialStep,
  holdBack,
}: {
  session: string;
  initialStep: number;
  /**
   * Asked on every back press. True means the press was used for something else
   * (closing a dialog, or nothing while saving) and the step must not change.
   */
  holdBack: () => boolean;
}) {
  const [index, setIndex] = React.useState(initialStep);
  const current = React.useRef(initialStep);
  const hold = React.useRef(holdBack);
  // Set while `unwind` steps back on its own account.
  const onUnwound = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    hold.current = holdBack;
  });

  const mark = React.useCallback(
    (step: number) => {
      window.history.pushState({ reconSession: session, reconStep: step }, "");
    },
    [session],
  );

  React.useEffect(() => {
    const onPop = () => {
      if (onUnwound.current) {
        onUnwound.current();
        return;
      }
      const marker = readMarker();
      // Off the form: Next is already showing the other page.
      if (!marker) return;
      if (marker.reconSession !== session) {
        window.history.back();
        return;
      }
      if (marker.reconStep < current.current && hold.current()) {
        for (let i = marker.reconStep + 1; i <= current.current; i++) mark(i);
        return;
      }
      current.current = marker.reconStep;
      setIndex(marker.reconStep);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [session, mark]);

  const goTo = React.useCallback(
    (step: number) => {
      const from = current.current;
      if (step < from) {
        window.history.go(step - from); // onPop moves the screen
        return;
      }
      for (let i = from + 1; i <= step; i++) mark(i);
      current.current = step;
      setIndex(step);
      window.scrollTo({ top: 0 });
    },
    [mark],
  );

  /**
   * Step back to the form's first entry without changing the screen, so the
   * page that replaces it leaves no step behind for back to land on.
   */
  const unwind = React.useCallback(async () => {
    if (current.current === 0) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      // popstate always follows a go() with somewhere to go; never hang on it.
      const timer = setTimeout(done, 1000);
      onUnwound.current = done;
      window.history.go(-current.current);
    });
    // onUnwound stays set: the form is finished and answers no more back presses.
  }, []);

  return { index, goTo, unwind };
}
