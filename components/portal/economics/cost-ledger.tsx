"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  addCost,
  deleteCost,
  endCost,
  type CostResult,
} from "@/app/(portal)/portal/admin/economics/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addMonths,
  COST_CATEGORIES,
  formatMoney,
  formatMonth,
  type Cadence,
  type CostRow,
} from "@/lib/economics/model";

const SELECT =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";

const CADENCE_LABEL: Record<Cadence, string> = {
  once: "Just this month",
  monthly: "Every month",
  yearly: "Every year",
};

const categoryLabel = (id: string) =>
  COST_CATEGORIES.find((c) => c.id === id)?.label ?? id;

function describe(c: CostRow): string {
  const start = formatMonth(c.start_month.slice(0, 7));
  if (c.cadence === "once") return start;
  const every = c.cadence === "monthly" ? "Monthly" : "Yearly";
  return c.end_month
    ? `${every}, ${start} to ${formatMonth(c.end_month.slice(0, 7))}`
    : `${every} since ${start}`;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function MonthOptions({ months }: { months: string[] }) {
  return months.map((m) => (
    <option key={m} value={m}>
      {formatMonth(m)}
    </option>
  ));
}

/** Runs a ledger action, toasts the outcome and refreshes the totals. */
function useLedgerAction() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = (
    action: () => Promise<CostResult>,
    success: string,
    onDone?: () => void,
  ) =>
    startTransition(async () => {
      try {
        const res = await action();
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        toast.success(success);
        onDone?.();
        router.refresh();
      } catch {
        toast.error("That did not save. Try again.");
      }
    });
  return { pending, run };
}

export function CostLedger({
  costs,
  currentMonth,
}: {
  costs: CostRow[];
  currentMonth: string;
}) {
  const { pending, run } = useLedgerAction();
  const [category, setCategory] = React.useState<string>(COST_CATEGORIES[0].id);
  const [amount, setAmount] = React.useState("");
  const [cadence, setCadence] = React.useState<string>("once");
  const [month, setMonth] = React.useState(currentMonth);
  const [note, setNote] = React.useState("");
  const months = Array.from({ length: 24 }, (_, i) =>
    addMonths(currentMonth, -i),
  );

  return (
    <section aria-labelledby="ledger" className="flex flex-col gap-3">
      <div>
        <h2 id="ledger" className="font-heading font-semibold">
          Costs you enter
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Add ads and usage bills each month. Fixed bills can repeat on their
          own. Stripe fees are already counted.
        </p>
      </div>

      <form
        className="grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => addCost({ category, amount, cadence, month, note }),
            "Cost added.",
            () => {
              setAmount("");
              setNote("");
            },
          );
        }}
      >
        <Field label="Category">
          <select
            className={SELECT}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {COST_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Amount (US dollars)">
          <Input
            className="h-9"
            inputMode="decimal"
            placeholder="25.00"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={cadence === "once" ? "Month" : "First month"}>
          <select
            className={SELECT}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <MonthOptions months={months} />
          </select>
        </Field>
        <Field label="Repeats">
          <select
            className={SELECT}
            value={cadence}
            onChange={(e) => setCadence(e.target.value)}
          >
            {Object.entries(CADENCE_LABEL).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Note (optional)">
            <Input
              className="h-9"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={pending}
          className="w-fit"
        >
          {pending && <Loader2 className="animate-spin" />}
          Add cost
        </Button>
      </form>

      {costs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No costs entered yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {costs.map((c) => (
            <LedgerRow key={c.id} cost={c} currentMonth={currentMonth} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LedgerRow({
  cost,
  currentMonth,
}: {
  cost: CostRow;
  currentMonth: string;
}) {
  const { pending, run } = useLedgerAction();
  const [mode, setMode] = React.useState<"view" | "end" | "delete">("view");
  const [lastMonth, setLastMonth] = React.useState(currentMonth);
  const label = categoryLabel(cost.category);
  const start = cost.start_month.slice(0, 7);
  const endOptions: string[] = [];
  for (let m = currentMonth; m >= start; m = addMonths(m, -1))
    endOptions.push(m);

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <div className="font-medium">{label}</div>
        <div className="text-xs break-words text-muted-foreground">
          {describe(cost)}
          {cost.note ? ` · ${cost.note}` : ""}
        </div>
      </div>
      <div className="font-medium tabular-nums">
        {formatMoney(cost.amount_cents)}
      </div>
      <div className="flex items-center gap-1">
        {mode === "view" && (
          <>
            {cost.cadence !== "once" && !cost.end_month && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`End ${label}`}
                onClick={() => setMode("end")}
              >
                End
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Delete ${label}, ${describe(cost)}`}
              onClick={() => setMode("delete")}
            >
              Delete
            </Button>
          </>
        )}
        {mode === "end" && (
          <>
            <select
              aria-label="Last month charged"
              className={SELECT}
              value={lastMonth}
              onChange={(e) => setLastMonth(e.target.value)}
            >
              <MonthOptions months={endOptions} />
            </select>
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                run(
                  () => endCost(cost.id, lastMonth),
                  `${label} ends after ${formatMonth(lastMonth)}.`,
                  () => setMode("view"),
                )
              }
            >
              Set last month
            </Button>
          </>
        )}
        {mode === "delete" && (
          <Button
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() =>
              run(() => deleteCost(cost.id), "Cost deleted.", () =>
                setMode("view"),
              )
            }
          >
            Delete from every month
          </Button>
        )}
        {mode !== "view" && (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => setMode("view")}
          >
            Cancel
          </Button>
        )}
      </div>
    </li>
  );
}
