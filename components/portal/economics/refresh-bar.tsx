"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useRefresh } from "./use-refresh";

/**
 * When Stripe and the email receipts were last fetched, and a button to fetch
 * both again. With `stale` it fetches by itself on open. The page reloads once
 * Stripe answers; if Stripe is down, the old numbers stay.
 */
export function RefreshBar({
  stripeAt,
  receiptsAt,
  withReceipts,
  stale,
}: {
  stripeAt: string | null;
  receiptsAt: string | null;
  withReceipts: boolean;
  stale: boolean;
}) {
  const refresh = useRefresh();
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
    if (res?.status === 502) {
      toast.error("Stripe could not be reached. Try again in a bit.");
      // Receipts may still have come in.
      refresh();
    } else {
      toast.error("Could not refresh. Try again.");
    }
  }, [refresh]);

  const started = React.useRef(false);
  React.useEffect(() => {
    if (!stale || started.current) return;
    started.current = true;
    void run();
  }, [stale, run]);

  const label = pending
    ? `Fetching the latest from Stripe${withReceipts ? " and email receipts" : ""}…`
    : [
        stripeAt ? `Stripe data from ${stripeAt}` : "No Stripe data yet",
        receiptsAt && `Receipts checked ${receiptsAt}`,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
      <span role="status">{label}</span>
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
