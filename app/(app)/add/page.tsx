"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { StepShell } from "@/components/search/step-shell";
import type { ReconFormValues } from "@/components/recon/recon-form-fields";
import { VENDOR_TYPES } from "@/lib/constants/categories";
import type { VendorType } from "@/lib/constants/categories";
import { createClient } from "@/lib/supabase/client";
import {
  clearProgress,
  clearReconDraft,
  clearResumeFlag,
  loadProgress,
  loadReconDraft,
  type ReconDraft,
  type SavedProgress,
} from "@/lib/recon-draft";
import { findOwnRecon } from "@/lib/recon-entry";
import { uploadReconImages } from "@/lib/recon-upload";
import { getPendingOtpEmail } from "@/lib/auth/pending-otp";
import { openSignIn } from "@/lib/auth/sign-in-dialog";
import { createRecon } from "./actions";
import {
  AddReconForm,
  stepsFor,
  vendorNameOf,
  type FormSession,
  type Step,
  type VendorState,
} from "./add-recon-form";
import { readMarker, startStepHistory } from "./use-step-history";

/**
 * Add recon. This page decides what the form opens with: blank, a vendor from
 * the link, an unfinished form saved on this device, or a guest's recon to
 * publish now that they have signed in. The form itself is add-recon-form.tsx.
 */

const newId = () => crypto.randomUUID();

/** An unfinished form, on the step it was left on. */
function sessionFromProgress(p: SavedProgress, vendorPreset: boolean): FormSession {
  return {
    id: newId(),
    vendorPreset,
    step: Math.max(0, stepsFor(vendorPreset).indexOf(p.step as Step)),
    values: p.values as Partial<ReconFormValues>,
    vendorState: p.vendorState as unknown as VendorState,
    images: p.images,
  };
}

/** A guest's submitted recon, back where they pressed save. */
function sessionFromDraft(draft: ReconDraft): FormSession {
  const p = draft.payload as Partial<ReconFormValues>;
  return {
    id: newId(),
    vendorPreset: false,
    step: stepsFor(false).length - 1,
    values: {
      vendorType: p.vendorType,
      reconType: p.reconType,
      ...(p.collectedMonth ? { collectedMonth: Number(p.collectedMonth) } : {}),
      ...(p.collectedYear ? { collectedYear: Number(p.collectedYear) } : {}),
      priceText: p.priceText ?? "",
      priceDetails: p.priceDetails ?? "",
      serviceRegion: p.serviceRegion ?? "",
      notes: p.notes ?? "",
    },
    vendorState: draft.vendorState as unknown as VendorState,
    images: draft.images,
  };
}

type Screen =
  | { kind: "loading" }
  | { kind: "publishing" }
  | { kind: "offer"; progress: SavedProgress }
  | { kind: "form"; session: FormSession; draftMissing?: boolean };

function AddRecon() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preVendorId = searchParams.get("vendorId") ?? undefined;
  const preVendorName = searchParams.get("vendorName") ?? undefined;
  const rawVendorType = searchParams.get("vendorType");
  const preVendorType: VendorType | undefined =
    rawVendorType && (VENDOR_TYPES as readonly string[]).includes(rawVendorType)
      ? (rawVendorType as VendorType)
      : undefined;

  // Show a back button on the first step only when the user arrived from
  // another page (Planning Hub or a vendor page), which passes a `from` return
  // path. Arriving via the "+" tab has no `from`. Restrict to internal paths to
  // avoid an open-redirect through the link.
  const rawFrom = searchParams.get("from");
  const backHref =
    rawFrom && rawFrom.startsWith("/") && !rawFrom.startsWith("//")
      ? rawFrom
      : null;

  // Guests publish via an emailed sign-in code: the form (incl. photos) is
  // stashed locally and published once they authenticate. `resume=1` marks that
  // return trip.
  const isResume = searchParams.get("resume") === "1";

  const [screen, setScreen] = React.useState<Screen>(
    isResume ? { kind: "publishing" } : { kind: "loading" },
  );
  const [userId, setUserId] = React.useState<string | null>(null);

  function open(session: FormSession, opts: { url?: string; draftMissing?: boolean } = {}) {
    startStepHistory(session.id, session.step, opts.url);
    setScreen({ kind: "form", session, draftMissing: opts.draftMissing });
  }

  /** The form this link asks for, with nothing filled in. */
  const newSession = (): FormSession => ({
    id: newId(),
    vendorPreset: !!preVendorId,
    step: 0,
    values: preVendorType ? { vendorType: preVendorType } : {},
    // A vendor named in the URL is the same case as one picked from search.
    vendorState: preVendorId
      ? {
          mode: "existing",
          existingVendorId: preVendorId,
          existingName: preVendorName,
          existingVendorType: preVendorType,
        }
      : { mode: "none" },
    images: [],
  });

  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;

    /** Publish the recon a guest wrote before signing in. */
    async function publishDraft() {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      // Signed out with ?resume=1 in the URL: just show the form.
      if (!user) return openForm(null);
      setUserId(user.id);

      // Stop the watcher from re-routing here regardless of outcome.
      clearResumeFlag();
      const draft = await loadReconDraft().catch(() => null);
      // Clear before publishing so a mid-publish refresh can't double-submit.
      await clearReconDraft().catch(() => {});
      if (!draft) return open(newSession(), { draftMissing: true });

      let duplicateEntryId: string | undefined;
      try {
        const vendorId = draft.payload.vendorId as string | undefined;
        const own = vendorId && (await findOwnRecon(supabase, user.id, vendorId));
        const result = own
          ? ({ ok: false, reason: "duplicate", entryId: own } as const)
          : await createRecon({
              ...draft.payload,
              media: await uploadReconImages(supabase, user.id, draft.images),
            } as Parameters<typeof createRecon>[0]);
        if (result.ok) {
          await clearProgress().catch(() => {});
          router.replace(result.href);
          return;
        }
        if (result.reason === "duplicate") duplicateEntryId = result.entryId;
      } catch {
        // Falls through to the form, like any other failure.
      }
      // Nothing is lost: the form reopens filled in, and saves itself again.
      open({ ...sessionFromDraft(draft), duplicateEntryId }, { url: "/add" });
      if (!duplicateEntryId) {
        toast.error(
          "We couldn't save your recon automatically. Please review it and tap Save recon.",
        );
      }
    }

    async function openForm(user: string | null) {
      setUserId(user);

      // Reopen the code screen for a guest who sent themselves a code, left to
      // read it, and came back to a cold start (routine on iOS, which discards
      // backgrounded PWAs). Gated on the draft still being there: without it
      // there is nothing left to publish, so the code came from the sign-in
      // overlay and goes back to it.
      const codeSentTo = user ? null : getPendingOtpEmail();
      if (codeSentTo) {
        const draft = await loadReconDraft().catch(() => null);
        if (draft) return open({ ...sessionFromDraft(draft), codeSentTo });
        openSignIn({ returnTo: null, source: "resume" });
      }

      const saved = await loadProgress().catch(() => null);
      // Someone else's, on a shared device. A guest's own carries over to the
      // account they then sign in to.
      const progress = saved && (saved.userId === null || saved.userId === user) ? saved : null;
      if (!progress) return open(newSession());

      // A refresh, or back into the form from another page: this history entry
      // belongs to that form, so carry on without asking.
      const marker = readMarker();
      if (marker?.reconSession === progress.sessionId) {
        const session = sessionFromProgress(progress, progress.vendorPreset);
        const last = stepsFor(session.vendorPreset).length - 1;
        setScreen({
          kind: "form",
          session: {
            ...session,
            id: progress.sessionId,
            step: Math.min(marker.reconStep, last),
          },
        });
        return;
      }
      setScreen({ kind: "offer", progress });
    }

    void (async () => {
      if (isResume) return publishDraft();
      const { data } = await createClient().auth.getSession();
      await openForm(data.session?.user.id ?? null);
    })();
    // Runs once: later URL changes are this page's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (screen.kind === "loading") return <Loading />;

  // Returning from the sign-in step: auto-publishing the saved draft.
  if (screen.kind === "publishing") {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Loader2 className="size-7 animate-spin text-primary" />
        <p className="text-sm font-medium">Saving your recon…</p>
        <p className="text-xs text-muted-foreground">
          Hang tight — we&apos;re saving the recon you started.
        </p>
      </div>
    );
  }

  if (screen.kind === "offer") {
    const { progress } = screen;
    const savedVendor = progress.vendorState as unknown as VendorState;
    const savedName = vendorNameOf(savedVendor);
    const sameVendor = !!preVendorId && savedVendor.existingVendorId === preVendorId;
    return (
      <StepShell>
        <h1 className="font-display text-[2rem] font-semibold leading-tight">
          You have recon in progress
        </h1>
        <div className="mt-8 flex flex-col gap-3">
          <Button
            size="lg"
            className="h-auto min-h-12 whitespace-normal py-2.5 text-base"
            // With a vendor step, so they can go back and change the vendor.
            onClick={() => open(sessionFromProgress(progress, false))}
          >
            {savedName ? `Continue with ${savedName}` : "Continue"}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-auto min-h-12 whitespace-normal py-2.5 text-base"
            // The saved one is replaced once they fill something in, not before:
            // changing their mind here costs nothing.
            onClick={() => open(newSession())}
          >
            {sameVendor
              ? "Start over"
              : preVendorName
                ? `Add recon for ${preVendorName}`
                : "Start new recon"}
          </Button>
        </div>
      </StepShell>
    );
  }

  return (
    <>
      {/* Saved draft couldn't be found on this device (e.g. link opened elsewhere). */}
      {screen.draftMissing && (
        <div className="mx-auto w-full max-w-[480px] px-5 pt-4">
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            We couldn&apos;t find your saved recon on this device. If you started it
            on another phone or computer, please re-enter it here.
          </div>
        </div>
      )}
      <AddReconForm
        // A new session is a new form: every field, the search box included.
        key={screen.session.id}
        session={screen.session}
        userId={userId}
        backHref={backHref}
        onStartOver={() =>
          open(
            {
              id: newId(),
              vendorPreset: false,
              step: 0,
              values: {},
              vendorState: { mode: "none" },
              images: [],
            },
            // Drops the vendor (and its way back) from the address.
            { url: "/add" },
          )
        }
      />
    </>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </div>
  );
}

// Suspense is required by Next 16 around anything that reads useSearchParams.
export default function AddReconPage() {
  return (
    <React.Suspense fallback={<Loading />}>
      <AddRecon />
    </React.Suspense>
  );
}
