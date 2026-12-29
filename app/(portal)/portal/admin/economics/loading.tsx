import { Loader2 } from "lucide-react";

/** Shown while the page reads the cost ledger and, when needed, Stripe. */
export default function EconomicsLoading() {
  return (
    <div className="flex flex-col gap-6 py-2">
      <p
        role="status"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2
          aria-hidden
          className="size-4 animate-spin motion-reduce:animate-none"
        />
        Fetching the latest numbers…
      </p>
      <div
        aria-hidden
        className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none"
      >
        <div className="h-6 w-40 rounded bg-muted" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="h-28 rounded-xl bg-muted" />
          <div className="h-28 rounded-xl bg-muted" />
          <div className="h-28 rounded-xl bg-muted" />
        </div>
        <div className="h-64 rounded-xl bg-muted" />
      </div>
    </div>
  );
}
