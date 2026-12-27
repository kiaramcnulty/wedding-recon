"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/**
 * `router.refresh()` that reliably shows its result. On Next 16.2.9 / React
 * 19.2.4, about one refresh in eight arrives but is not drawn until something
 * else on the page updates, which here meant old totals until the toast closed.
 * A few empty state updates are that something else.
 */
export function useRefresh() {
  const router = useRouter();
  const [, nudge] = React.useReducer((n: number) => n + 1, 0);
  return React.useCallback(() => {
    router.refresh();
    for (const ms of [150, 300, 600, 1200, 2500, 5000]) setTimeout(nudge, ms);
  }, [router]);
}
