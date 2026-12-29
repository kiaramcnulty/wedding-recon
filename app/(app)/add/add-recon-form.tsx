"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Loader2, Mail } from "lucide-react";

import { usesServiceRegion } from "@/lib/constants/categories";
import type { VendorType } from "@/lib/constants/categories";
import { createClient } from "@/lib/supabase/client";
import {
  clearProgress,
  clearReconDraft,
  clearResumeFlag,
  saveProgress,
  saveReconDraft,
  setResumeFlag,
} from "@/lib/recon-draft";
import { EMPTY_RECON_ERROR, findOwnRecon } from "@/lib/recon-entry";
import { onAddTap } from "@/lib/add-recon-tap";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Optional,
  ReconDetailFields,
  ReconNotesField,
  ReconPriceFields,
  ServiceRegionField,
  VendorTypeField,
  reconFormSchema,
  type ReconFormValues,
} from "@/components/recon/recon-form-fields";
import { PlacesCombobox } from "@/components/add/places-combobox";
import {
  MANUAL_LOCATION_ERROR,
  manualSelectionHasLocation,
} from "@/lib/vendor/manual-entry";
import type {
  PlaceSelection,
  ManualSelection,
  ExistingVendorSelection,
} from "@/components/add/places-combobox";
import { ImageUpload } from "@/components/add/image-upload";
import { OtpCodeForm } from "@/components/auth/otp-code-form";
import { clearPendingOtpEmail, setPendingOtpEmail } from "@/lib/auth/pending-otp";
import { openSignIn } from "@/lib/auth/sign-in-dialog";
import { useIsStandalone } from "@/lib/use-standalone";
import { PrimaryButton, StepShell } from "@/components/search/step-shell";
import { useHistoryBack } from "@/components/history-back-button";
import { cn } from "@/lib/utils";
import { createRecon } from "./actions";
import { useStepHistory } from "./use-step-history";
import { uploadReconImages } from "@/lib/recon-upload";

type FormValues = ReconFormValues;

// ── Vendor state — managed outside react-hook-form since it comes from the
//    PlacesCombobox component, not a plain input ─────────────────────────────

export interface VendorState {
  mode: "none" | "google" | "manual" | "existing";
  // Existing Wedding Recon vendor (picked from search) — resolves to its id.
  existingVendorId?: string;
  existingName?: string;
  existingVendorType?: VendorType;
  // Google Places
  placeId?: string;
  placeName?: string;
  placeAddress?: string;
  placeCity?: string;
  placeRegion?: string;
  placeLat?: number | null;
  placeLng?: number | null;
  placeWebsite?: string;
  // Manual (location is geocoded and required)
  manualName?: string;
  manualCity?: string;
  manualAddress?: string | null;
  manualRegion?: string | null;
  manualLat?: number | null;
  manualLng?: number | null;
}

/** The vendor's name, however it was chosen. */
export function vendorNameOf(v: VendorState): string | undefined {
  return v.existingName ?? v.placeName ?? v.manualName;
}

// ── Steps ────────────────────────────────────────────────────────────────────
// Framed like the guided vendor search on /start (components/search/step-shell).

export type Step = "vendor" | "details" | "pricing" | "other";

/** A vendor that came with the link has already answered the first one. */
export const stepsFor = (vendorPreset: boolean): Step[] =>
  vendorPreset ? ["details", "pricing", "other"] : ["vendor", "details", "pricing", "other"];

/** Field labels at the size the /start questions use. */
const FIELDS_CLASS = "mt-6 flex flex-col gap-6 [&_[data-slot=label]]:text-base";

/**
 * One step's screen. Every step stays mounted and only the current one shows:
 * the vendor search and the photo picker hold their own state, and Back must
 * not lose it. Coming out of `hidden` replays the step-in fade.
 */
function StepPanel({
  active,
  title,
  subtitle,
  children,
}: {
  active: boolean;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(active ? "animate-step-in" : "hidden")}>
      <h1 className="font-display text-[2rem] font-semibold leading-tight">{title}</h1>
      {subtitle && <p className="mt-2 text-muted-foreground">{subtitle}</p>}
      {children}
    </div>
  );
}

/** What a form opens with: blank, a vendor from the link, or saved answers. */
export interface FormSession {
  id: string;
  vendorPreset: boolean;
  /** Index into `stepsFor(vendorPreset)`. */
  step: number;
  values: Partial<FormValues>;
  vendorState: VendorState;
  images: File[];
  /** Reopen the code step for a guest who left to read the email. */
  codeSentTo?: string;
  /** Publishing found their own recon already on this vendor. */
  duplicateEntryId?: string;
}

export function AddReconForm({
  session,
  userId,
  backHref,
  onStartOver,
}: {
  session: FormSession;
  /** The account signed in on this device, or null for a guest. */
  userId: string | null;
  backHref: string | null;
  onStartOver: () => void;
}) {
  const router = useRouter();
  const leaveForm = useHistoryBack({ cameFromApp: true, fallback: backHref ?? "/explore" });

  const [vendorState, setVendorState] = React.useState<VendorState>(session.vendorState);
  // An existing vendor's type is canonical and the server action ignores what
  // this form sends for it, so it is not asked. A Google place or a manual
  // entry is a new vendor, and the submitter sets its type.
  const lockVendorType =
    vendorState.mode === "existing" && !!vendorState.existingVendorType;

  const steps = stepsFor(session.vendorPreset);
  // Saved answers bring a vendor the search box knows nothing about; step 1
  // then names it with a Change button instead.
  const [showVendorName, setShowVendorName] = React.useState(
    session.vendorState.mode !== "none",
  );
  const [images, setImages] = React.useState<File[]>(session.images);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [vendorError, setVendorError] = React.useState<string | null>(null);
  const [emptyError, setEmptyError] = React.useState(false);
  const [askStartOver, setAskStartOver] = React.useState(false);

  // Auth gates which submit path runs and whether the email field is shown.
  const [authState, setAuthState] = React.useState<"loading" | "guest" | "user">(
    "loading",
  );
  const [email, setEmail] = React.useState(session.codeSentTo ?? "");
  const [emailError, setEmailError] = React.useState<string | null>(null);
  // Email address we sent a sign-in code to; non-null swaps in the "check email" view.
  const [sentTo, setSentTo] = React.useState<string | null>(session.codeSentTo ?? null);
  // The draft lives in THIS app's IndexedDB, so finishing anywhere else loses it.
  const isStandalone = useIsStandalone();

  // Only ever rendered in the browser (the page reads saved answers first), so
  // the device's own clock is safe here.
  const [{ currentMonth, currentYear }] = React.useState(() => {
    const now = new Date();
    return { currentMonth: now.getMonth() + 1, currentYear: now.getFullYear() };
  });

  const {
    control,
    handleSubmit,
    setValue,
    trigger,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(reconFormSchema),
    defaultValues: {
      collectedMonth: currentMonth,
      collectedYear: currentYear,
      priceText: "",
      priceDetails: "",
      serviceRegion: "",
      notes: "",
      ...session.values,
    },
  });

  const values = watch();
  const vendorType = values.vendorType;
  const hasPrice = !!(values.priceText?.trim() || values.priceDetails?.trim());
  const hasContent = hasPrice || !!values.notes?.trim() || images.length > 0;
  // Anything of theirs in the form. The date is prefilled and a vendor from the
  // link was not typed, so neither counts.
  const started =
    hasContent ||
    !!values.reconType ||
    !!values.serviceRegion?.trim() ||
    (!session.vendorPreset && vendorState.mode !== "none");

  // ── Back presses ───────────────────────────────────────────────────────────

  const { index: stepIndex, goTo, unwind } = useStepHistory({
    session: session.id,
    initialStep: session.step,
    holdBack: () => {
      if (askStartOver) setAskStartOver(false);
      else if (lateDuplicate) setLateDuplicate(null);
      else if (sentTo) leaveCodeStep();
      else return isSubmitting;
      return true;
    },
  });
  const step = steps[stepIndex];
  const isLastStep = stepIndex === steps.length - 1;
  const goToStep = (next: Step) => goTo(steps.indexOf(next));

  // ── Saving as they go ──────────────────────────────────────────────────────

  // Set once the recon is saved or thrown away: nothing may write after that.
  const closed = React.useRef(false);
  const pendingSave = React.useRef<(() => void) | null>(null);
  const wroteProgress = React.useRef(session.values.reconType !== undefined || session.step > 0);
  const lastWrite = React.useRef<Promise<void>>(Promise.resolve());
  // `values` is a new object each render; its contents are what matter.
  const valuesKey = JSON.stringify(values);

  React.useEffect(() => {
    // Untouched and never saved: leave whatever another form saved alone.
    if (!started && !wroteProgress.current) return;
    const save = () => {
      pendingSave.current = null;
      if (closed.current) return;
      wroteProgress.current = started;
      // Private mode or a full disk: the form still works, it just is not saved.
      lastWrite.current = lastWrite.current
        .then(() =>
          started
            ? saveProgress({
                sessionId: session.id,
                userId,
                step,
                vendorPreset: session.vendorPreset,
                values: JSON.parse(valuesKey) as Record<string, unknown>,
                vendorState: vendorState as unknown as Record<string, unknown>,
                images,
              })
            : clearProgress(),
        )
        .catch(() => {});
    };
    pendingSave.current = save;
    const timer = setTimeout(save, 300);
    return () => clearTimeout(timer);
  }, [started, valuesKey, vendorState, images, step, session.id, session.vendorPreset, userId]);

  // Leaving inside that 300ms, by a tab tap or by switching apps.
  React.useEffect(() => {
    const flush = () => pendingSave.current?.();
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const discardProgress = async () => {
    closed.current = true;
    await lastWrite.current;
    await clearProgress().catch(() => {});
  };

  // The + tab, tapped from here. With nothing started there is nothing to ask;
  // on a vendor's form it then means "a different vendor".
  React.useEffect(() =>
    onAddTap(() => {
      if (isSubmitting || sentTo) return;
      if (started) setAskStartOver(true);
      else if (session.vendorPreset) onStartOver();
    }),
  );

  // ── Already covered ────────────────────────────────────────────────────────

  // Their own entry on the chosen vendor, looked up as soon as it is chosen:
  // one entry per vendor, so finding out at Save would waste the whole form.
  const [ownRecon, setOwnRecon] = React.useState<{ vendorId: string; entryId: string } | null>(
    null,
  );
  // The same found with the form already under way; asked in a dialog, so what
  // they wrote stays readable behind it.
  const [lateDuplicate, setLateDuplicate] = React.useState<string | null>(
    session.duplicateEntryId ?? null,
  );
  const existingVendorId =
    vendorState.mode === "existing" ? vendorState.existingVendorId : undefined;
  const ownEntryId =
    ownRecon && ownRecon.vendorId === existingVendorId ? ownRecon.entryId : null;

  React.useEffect(() => {
    if (!userId || !existingVendorId) return;
    let active = true;
    void findOwnRecon(createClient(), userId, existingVendorId).then((entryId) => {
      if (!active || !entryId) return;
      setOwnRecon({ vendorId: existingVendorId, entryId });
      if (session.vendorPreset) setLateDuplicate(entryId);
    });
    return () => {
      active = false;
    };
  }, [userId, existingVendorId, session.vendorPreset]);

  async function openOwnRecon(entryId: string) {
    const from = backHref ? `?from=${encodeURIComponent(backHref)}` : "";
    await unwind();
    router.replace(`/recon/${entryId}/edit${from}`);
  }

  // From step 1, where nothing but the vendor has been given.
  async function editOwnRecon() {
    if (!ownEntryId) return;
    if (!hasContent) await discardProgress();
    await openOwnRecon(ownEntryId);
  }

  React.useEffect(() => {
    let active = true;
    void createClient()
      .auth.getUser()
      .then(({ data: { user } }) => {
        if (active) setAuthState(user ? "user" : "guest");
      });
    return () => {
      active = false;
    };
  }, []);

  // Build the structured `__input` payload from the current form + vendor state.
  // Shared by the immediate (authed) publish and the saved guest draft so resume
  // republishes byte-for-byte identical data.
  const buildInputPayload = React.useCallback(
    (values: FormValues) => ({
      // Where the post-save redirect sends the user, so the vendor page they
      // land on still knows where they came from (Explore/Hub).
      ...(backHref ? { returnTo: backHref } : {}),
      // An existing vendor (URL param or picked from search) resolves straight
      // to its id — no new row is created.
      ...(vendorState.mode === "existing"
        ? { vendorId: vendorState.existingVendorId }
        : {}),
      ...(vendorState.mode === "google"
        ? {
            placeId: vendorState.placeId,
            placeName: vendorState.placeName,
            placeAddress: vendorState.placeAddress,
            placeCity: vendorState.placeCity,
            placeRegion: vendorState.placeRegion,
            placeLat: vendorState.placeLat,
            placeLng: vendorState.placeLng,
            placeWebsite: vendorState.placeWebsite,
          }
        : {}),
      ...(vendorState.mode === "manual"
        ? {
            manualName: vendorState.manualName,
            manualCity: vendorState.manualCity,
            manualAddress: vendorState.manualAddress,
            manualRegion: vendorState.manualRegion,
            manualLat: vendorState.manualLat,
            manualLng: vendorState.manualLng,
          }
        : {}),
      vendorType: values.vendorType,
      reconType: values.reconType,
      collectedMonth: values.collectedMonth,
      collectedYear: values.collectedYear,
      priceText: values.priceText,
      priceDetails: values.priceDetails,
      // Hidden, but possibly still filled in, once the type stops traveling.
      serviceRegion: usesServiceRegion(values.vendorType) ? values.serviceRegion : undefined,
      notes: values.notes,
    }),
    [backHref, vendorState],
  );

  function handlePlaceSelect(place: PlaceSelection) {
    // Parse city/region from secondaryText heuristic (e.g. "Denver, CO, USA")
    const parts = (place.address ?? "").split(",").map((s) => s.trim());
    const city = parts[parts.length - 3] ?? parts[0] ?? undefined;
    const region = parts[parts.length - 2] ?? undefined;

    setVendorState({
      mode: "google",
      placeId: place.placeId,
      placeName: place.name,
      placeAddress: place.address ?? undefined,
      placeCity: city,
      placeRegion: region,
      placeLat: place.lat,
      placeLng: place.lng,
      placeWebsite: place.website ?? undefined,
    });
    setVendorError(null);
  }

  function handleManualSelect(entry: ManualSelection) {
    setVendorState({
      mode: "manual",
      manualName: entry.name,
      manualCity: entry.city,
      manualAddress: entry.address,
      manualRegion: entry.region,
      manualLat: entry.lat,
      manualLng: entry.lng,
    });
    setVendorError(null);
  }

  function handleSelectExisting(vendor: ExistingVendorSelection) {
    setVendorState({
      mode: "existing",
      existingVendorId: vendor.vendorId,
      existingName: vendor.name,
      existingVendorType: vendor.vendorType,
    });
    // The existing vendor's type is canonical; reflect it in the (now locked) chip.
    setValue("vendorType", vendor.vendorType);
    setVendorError(null);
  }

  function handleVendorClear() {
    // Do not carry an existing vendor's type over to whatever replaces it.
    // Null, not undefined: react-hook-form reads undefined as "use the default",
    // which for a restored form is the type being cleared.
    if (vendorState.mode === "existing") {
      setValue("vendorType", null as unknown as VendorType);
    }
    setVendorState({ mode: "none" });
    setShowVendorName(false);
    setVendorError(null);
  }

  /** What is wrong with the chosen vendor, if anything. */
  function vendorProblem(): string | null {
    if (vendorState.mode === "none") return "Please search for or enter a vendor name";
    // Manual entries must resolve a real location so they can appear on the map.
    if (
      vendorState.mode === "manual" &&
      !manualSelectionHasLocation({
        lat: vendorState.manualLat,
        lng: vendorState.manualLng,
      })
    ) {
      return MANUAL_LOCATION_ERROR;
    }
    return null;
  }

  async function handleContinue() {
    if (step === "vendor") {
      if (ownEntryId) return;
      const problem = vendorProblem();
      setVendorError(problem);
      if (problem) return;
    }
    if (step === "details" && !(await trigger(["vendorType", "reconType"]))) return;
    goTo(stepIndex + 1);
  }

  async function onSubmit(values: FormValues) {
    if (isSubmitting) return;
    const problem = vendorProblem();
    setVendorError(problem);
    if (problem) {
      goToStep("vendor");
      return;
    }
    setEmptyError(!hasContent);
    if (!hasContent) return;

    const inputPayload = buildInputPayload(values);

    // Guests don't have an account yet: stash the draft locally, email a sign-in
    // code, and publish on return (see the page's resume branch).
    if (authState === "guest") {
      const trimmed = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        setEmailError("Enter a valid email address");
        return;
      }
      setEmailError(null);
      setIsSubmitting(true);
      try {
        await saveReconDraft({
          payload: inputPayload,
          vendorState: vendorState as unknown as Record<string, unknown>,
          images,
        });
        setResumeFlag();

        const supabase = createClient();
        const { error } = await supabase.auth.signInWithOtp({
          email: trimmed,
          options: {
            // Inert with the current template, which renders {{ .SiteURL }}
            // /auth/callback itself and never reads {{ .RedirectTo }}. Kept
            // because it is what a template switched to {{ .ConfirmationURL }}
            // would read — changing one without the other changes nothing.
            emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
          },
        });
        if (error) {
          clearResumeFlag();
          toast.error(error.message ?? "Something went wrong. Please try again.");
          setIsSubmitting(false);
          return;
        }
        setPendingOtpEmail(trimmed);
        setSentTo(trimmed);
      } catch {
        clearResumeFlag();
        toast.error("Something went wrong. Please try again.");
        setIsSubmitting(false);
      }
      return;
    }

    // Authenticated: compress + upload photos straight to Storage, then publish.
    setIsSubmitting(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        // Session lapsed between mount and submit.
        setIsSubmitting(false);
        openSignIn({ source: "add_recon" });
        return;
      }
      const own =
        existingVendorId && (await findOwnRecon(supabase, user.id, existingVendorId));
      const result = own
        ? ({ ok: false, reason: "duplicate", entryId: own } as const)
        : await createRecon({
            ...inputPayload,
            media: await uploadReconImages(supabase, user.id, images),
          });
      if (result.ok) {
        await discardProgress();
        await unwind();
        // `replace`: a saved form should not be reachable by pressing back.
        router.replace(result.href);
        return;
      }
      if (result.reason === "duplicate") setLateDuplicate(result.entryId);
      else toast.error(result.message);
      setIsSubmitting(false);
    } catch {
      toast.error("We couldn't save your recon. Please try again.");
      setIsSubmitting(false);
    }
  }

  // Code sent: the guest finishes RIGHT HERE.
  //
  // This screen is why the code matters more here than on the login page. The
  // draft — including the photo Files — is in this app's IndexedDB, and the
  // session has to be minted in this app's cookie jar. Finishing via the emailed
  // link satisfies neither: it lands in the browser, which has no draft and
  // whose session the PWA cannot see. The old copy said "open it on this
  // device", which is true and still not enough — device was never the unit,
  // the app is.
  //
  // Verifying here signs them in without leaving the page, then hands off to
  // /auth/post-signin → (onboarding →) explore, where ResumePublishWatcher sees
  // the resume flag set at submit time and routes to /add?resume=1 to publish.
  // Deliberately NOT a direct jump to ?resume=1: that would skip onboarding for
  // a new account, publishing under a placeholder username with no TOS accepted.
  //
  // An overlay, so the recon they just wrote stays visible behind it.
  function leaveCodeStep() {
    clearPendingOtpEmail();
    // Cancelled: a later sign-in for some other reason must not publish this.
    // What they wrote stays saved as an unfinished form.
    clearResumeFlag();
    void clearReconDraft().catch(() => {});
    setSentTo(null);
    setIsSubmitting(false);
  }
  const codeDialog = (
    <Dialog
      open={sentTo !== null}
      onOpenChange={(open, details) => {
        // A stray tap beside the card must not throw away a code on its way.
        if (!open && details.reason !== "outside-press") leaveCodeStep();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <div className="flex size-10 items-center justify-center rounded-full bg-primary/10">
            <Mail className="size-5 text-primary" />
          </div>
          <DialogTitle>Check your email</DialogTitle>
          <DialogDescription>
            We sent a sign-in code to <strong>{sentTo}</strong>. Enter it here to
            finish saving — your recon, including photos, is stored in this app,
            so this is where it has to be published from.
          </DialogDescription>
        </DialogHeader>
        {/* Back to the recon form with everything still in it. */}
        <OtpCodeForm
          email={sentTo ?? ""}
          backLabel="Back to your recon"
          onBack={leaveCodeStep}
        />
        <p className="text-center text-xs text-muted-foreground">
          {isStandalone
            ? "Do not use the link in the email — it opens in your browser, which cannot see the recon you just wrote here."
            : "The email also has a link, but open it in this same browser or your saved recon will not be there."}
        </p>
      </DialogContent>
    </Dialog>
  );

  const vendorName = vendorNameOf(vendorState);
  const onBack =
    stepIndex > 0 ? () => window.history.back() : backHref ? leaveForm : undefined;

  return (
    <StepShell
      animate={false}
      progress={{ step: stepIndex + 1, total: steps.length }}
      onBack={isSubmitting ? undefined : onBack}
    >
      {codeDialog}

      {/* Mid-save, a tap on the tab bar would leave with the save half done. */}
      {isSubmitting && !sentTo && <div className="fixed inset-0 z-40 cursor-progress" />}

      <Dialog open={askStartOver} onOpenChange={setAskStartOver}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>You have recon in progress</DialogTitle>
            {vendorName && <DialogDescription>{vendorName}</DialogDescription>}
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={() => setAskStartOver(false)}>
              Keep going
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => void discardProgress().then(onStartOver)}
            >
              Start over
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={lateDuplicate !== null}
        onOpenChange={(open) => {
          if (!open) setLateDuplicate(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>You already have recon on this vendor</DialogTitle>
            <DialogDescription>Add anything new to that one.</DialogDescription>
          </DialogHeader>
          <Button
            size="lg"
            onClick={() => lateDuplicate && void openOwnRecon(lateDuplicate)}
          >
            Edit my recon
          </Button>
        </DialogContent>
      </Dialog>

      <form
        // Enter in a field moves on a step; only the last step saves.
        onSubmit={(e) => {
          if (isLastStep) {
            void handleSubmit(onSubmit, () => goToStep("details"))(e);
            return;
          }
          e.preventDefault();
          void handleContinue();
        }}
        className="flex flex-col"
        noValidate
      >
        <StepPanel
          active={step === "vendor"}
          title="Add recon for a vendor"
          subtitle="Keep your planning notes all in one place, and support future couples vetting."
        >
          <div className={FIELDS_CLASS}>
            <section className="space-y-1.5">
              {showVendorName ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-foreground px-3 py-3">
                  <span className="min-w-0 truncate font-medium">{vendorName}</span>
                  <button
                    type="button"
                    className="text-sm text-muted-foreground underline underline-offset-4"
                    onClick={handleVendorClear}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <PlacesCombobox
                  onSelectPlace={handlePlaceSelect}
                  onSelectExisting={handleSelectExisting}
                  onSelectManual={handleManualSelect}
                  onClear={handleVendorClear}
                />
              )}
              {vendorError && (
                <p className="text-xs text-destructive">{vendorError}</p>
              )}
              {ownEntryId && (
                <p className="pt-2 text-sm">You already have recon on this vendor.</p>
              )}
            </section>
          </div>
        </StepPanel>

        <StepPanel active={step === "details"} title="Recon details" subtitle={vendorName}>
          <div className={FIELDS_CLASS}>
            {!lockVendorType && (
              <VendorTypeField control={control} errors={errors} lockVendorType={false} />
            )}
            <ReconDetailFields control={control} errors={errors} currentMonth={currentMonth} currentYear={currentYear} />
          </div>
        </StepPanel>

        <StepPanel active={step === "pricing"} title="Pricing recon" subtitle={vendorName}>
          <div className={FIELDS_CLASS}>
            <ReconPriceFields control={control} />
          </div>
        </StepPanel>

        <StepPanel active={step === "other"} title="Other recon" subtitle={vendorName}>
          <div className={FIELDS_CLASS}>
            <ReconNotesField control={control} optional={hasPrice} />
            <ServiceRegionField control={control} vendorType={vendorType} />

            <section className="space-y-2">
              <Label>Photos {hasPrice && <Optional />}</Label>
              <ImageUpload value={images} onChange={setImages} maxImages={4} />
              {emptyError && !hasContent && (
                <p role="alert" className="text-xs text-destructive">{EMPTY_RECON_ERROR}</p>
              )}
            </section>

            {/* ── Email (guests only) ──────────────────────────────────────────
                Guests publish via an emailed sign-in code; this is the address we
                sign them in or create their account with. Never attached to the recon. */}
            {authState === "guest" && (
              <section className="space-y-1.5">
                <Label htmlFor="email">Email address</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(null);
                  }}
                  autoComplete="email"
                  aria-invalid={emailError ? true : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  Used to sign in or create your account — it&apos;s not shared and
                  won&apos;t appear on your recon.
                </p>
                {emailError && (
                  <p className="text-xs text-destructive">{emailError}</p>
                )}
              </section>
            )}
          </div>
        </StepPanel>

        {/* Separate keys: one DOM button turning from Continue into Save would
            let a double tap on Continue save the recon. */}
        {isLastStep ? (
          <PrimaryButton
            key="save"
            type="submit"
            disabled={isSubmitting || authState === "loading"}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                {authState === "guest" ? "Sending link…" : "Saving…"}
              </>
            ) : authState === "guest" ? (
              "Email me a link to save"
            ) : (
              "Save recon"
            )}
          </PrimaryButton>
        ) : step === "vendor" && ownEntryId ? (
          <PrimaryButton key="edit" type="button" onClick={editOwnRecon}>
            Edit my recon
          </PrimaryButton>
        ) : (
          <PrimaryButton
            key="continue"
            type="submit"
            disabled={step === "vendor" && vendorState.mode === "none"}
          >
            {step === "pricing" && !hasPrice ? "Skip" : "Continue"}
          </PrimaryButton>
        )}
      </form>
    </StepShell>
  );
}
