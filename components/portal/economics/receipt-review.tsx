"use client";

import * as React from "react";
import { toast } from "sonner";

import {
  countReceipt,
  countReceipts,
  skipReceipt,
  type CostResult,
} from "@/app/(portal)/portal/admin/economics/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  COST_CATEGORIES,
  formatMoney,
  formatMonth,
  type ReceiptToReview,
} from "@/lib/economics/model";
import { useRefresh } from "./use-refresh";

/** Receipts found in email. None of them count until an admin says so. */
export function ReceiptReview({ receipts }: { receipts: ReceiptToReview[] }) {
  if (receipts.length === 0) return null;
  return (
    <section aria-labelledby="receipts" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="receipts" className="font-heading font-semibold">
            New receipts to check
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Found in your email. They are not in the totals until you count
            them.
          </p>
        </div>
        <CountAll receipts={receipts} />
      </div>
      <ul className="divide-y rounded-xl border">
        {receipts.map((r) => (
          <ReceiptRow key={r.id} receipt={r} />
        ))}
      </ul>
    </section>
  );
}

/** Counts every receipt that does not need a closer look, 200 at a time. */
function CountAll({ receipts }: { receipts: ReceiptToReview[] }) {
  const refresh = useRefresh();
  const [pending, setPending] = React.useState(false);
  const batch = receipts.filter((r) => !r.needsLook).slice(0, 200);
  if (batch.length < 2) return null;

  const left = receipts.length - batch.length;
  const total = batch.reduce((n, r) => n + (r.amount_cents ?? 0), 0);
  const run = async () => {
    setPending(true);
    const res = await countReceipts(batch.map((r) => r.id)).catch(
      (): CostResult => ({ ok: false, error: "That did not save. Try again." }),
    );
    setPending(false);
    if (res.ok) toast.success("Receipts counted.");
    else toast.error(res.error);
    refresh();
  };

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Button
        size="sm"
        disabled={pending}
        onClick={run}
        className="self-start sm:self-end"
      >
        Count {left ? batch.length : `all ${batch.length}`} (
        {formatMoney(total)})
      </Button>
      {left > 0 && (
        <span className="text-xs text-muted-foreground">
          Leaves {left} to check one by one
        </span>
      )}
    </div>
  );
}

function ReceiptRow({ receipt: r }: { receipt: ReceiptToReview }) {
  const refresh = useRefresh();
  const [pending, setPending] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [amount, setAmount] = React.useState("");
  const label =
    COST_CATEGORIES.find((c) => c.id === r.category)?.label ?? r.category;
  const date = new Date(`${r.charged_on}T00:00:00Z`).toLocaleDateString(
    "en-US",
    { timeZone: "UTC", dateStyle: "medium" },
  );
  const run = async (action: () => Promise<CostResult>, success: string) => {
    setPending(true);
    const res = await action().catch((): CostResult => ({
      ok: false,
      error: "That did not save. Try again.",
    }));
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setDone(true);
    toast.success(success);
    refresh();
  };

  if (done) return null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm">
      <div className="min-w-32 flex-1">
        <div>{label}</div>
        <div className="text-xs text-muted-foreground">
          {date}
          {r.reference && ` · ${r.reference}`}
        </div>
        {r.alreadyEntered !== null && (
          <div className="mt-1 text-xs text-amber-900">
            You already have {formatMoney(r.alreadyEntered)} for{" "}
            {formatMonth(r.charged_on.slice(0, 7))}. Counting this adds to it.
          </div>
        )}
      </div>
      <div className="ml-auto flex items-center gap-3">
        {r.amount_cents === null ? (
          <Input
            className="h-8 w-24"
            inputMode="decimal"
            placeholder="Amount"
            aria-label={`Amount of the ${label} receipt from ${date}, in US dollars`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        ) : (
          <span className="tabular-nums">{formatMoney(r.amount_cents)}</span>
        )}
        <Button
          size="sm"
          disabled={pending}
          aria-label={`Count the ${label} receipt from ${date}`}
          onClick={() =>
            run(() => countReceipt(r.id, amount), "Receipt counted.")
          }
        >
          Count it
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          aria-label={`Skip the ${label} receipt from ${date}`}
          onClick={() => run(() => skipReceipt(r.id), "Receipt skipped.")}
        >
          Skip
        </Button>
      </div>
    </li>
  );
}
