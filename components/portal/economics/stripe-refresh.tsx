"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

/**
 * When the Stripe numbers were fetched, and a button to fetch them again. With
 * `stale` it fetches by itself on open. The page reloads once Stripe answers;
 * if Stripe is down, the old numbers stay.
 */
export function StripeRefresh({
  fetchedAt,
  stale,
}: {
  fetchedAt: string | null;
  stale: boolean;
}) {
  const [pending, setPending] = React.useState(stale);

  const run = React.useCallback(async () => {
    const res = await fetch("/portal/admin/economics/refresh", {
      method: "POST",
    }).catch(() => null);
    if (res?.ok) {
      window.location.reload();
      return;
    }
    setPending(false);
    toast.error("Stripe could not be reached. Try again in a bit.");
  }, []);

  const started = React.useRef(false);
  React.useEffect(() => {
    if (!stale || started.current) return;
    started.current = true;
    void run();
  }, [stale, run]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
      <span role="status">
        {pending
          ? "Fetching the latest from Stripe…"
          : fetchedAt
            ? `Stripe data from ${fetchedAt}`
            : "No Stripe data yet"}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void run();
        }}
      >
        <RefreshCw
          className={pending ? "animate-spin motion-reduce:animate-none" : ""}
        />
        Refresh
      </Button>
    </div>
  );
}
