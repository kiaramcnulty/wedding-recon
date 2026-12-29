import * as React from "react";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sprig } from "@/components/ornaments";
import { cn } from "@/lib/utils";
import { StepProgress } from "./step-progress";

/**
 * The frame every step of a guided flow sits in: Back, the progress tracker,
 * a corner sprig, then the question. Shared by the vendor search journey
 * (`/start`) and Add recon (`/add`) so the two look like one product.
 */
export function StepShell({
  children,
  onBack,
  progress,
  animate = true,
}: {
  children: React.ReactNode;
  onBack?: () => void;
  progress?: { step: number; total: number } | null;
  /** Off when the caller keeps its steps mounted and animates each one itself. */
  animate?: boolean;
}) {
  return (
    // overflow-x-clip: the corner sprig sits a little past the edge and must
    // not give the page a sideways scroll (clip, not hidden, so no scroll box).
    <div
      className={cn(
        "relative mx-auto flex w-full max-w-[480px] flex-1 flex-col overflow-x-clip px-5 pb-10 pt-4",
        animate && "animate-step-in",
      )}
    >
      {/* A fine-line sprig in the top corner, like the welcome popup. */}
      <Sprig className="pointer-events-none absolute -right-2 -top-1 w-28 rotate-180 text-brand-ink/20" />
      {/* z-10: the welcome step pulls its wash up under this row. */}
      <div className="relative z-10 mb-4 h-8">
        {onBack && (
          <Button type="button" variant="ghost" size="sm" className="-ml-2 h-8" onClick={onBack}>
            <ChevronLeft className="size-4" /> Back
          </Button>
        )}
        {/* Centred on the screen, not after Back, so it holds still from step
            to step whether or not there is a Back button. */}
        {progress && (
          <StepProgress {...progress} className="absolute left-1/2 top-0.5 -translate-x-1/2" />
        )}
      </div>
      <div className="relative flex flex-1 flex-col">{children}</div>
    </div>
  );
}

export function PrimaryButton(props: React.ComponentProps<typeof Button>) {
  return <Button size="lg" {...props} className={cn("mt-8 h-12 w-full text-base", props.className)} />;
}
