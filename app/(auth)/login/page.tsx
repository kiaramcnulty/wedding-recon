"use client";

import { Suspense, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { BrandLockup } from "@/components/brand-lockup";
import { SignInForm } from "@/components/auth/sign-in-form";
import { createClient } from "@/lib/supabase/client";
import { clearPendingOtpEmail } from "@/lib/auth/pending-otp";
import { sanitizeSignInDestination } from "@/lib/auth/post-signin-redirect";

function LoginContent() {
  // Two different destinations, which used to be one param and could not be.
  //
  // `from` is where sign-in LANDS (stashed in the intent cookie by SignInForm);
  // `back` is where the back link RETURNS to. They are usually the same, but
  // the vendor flow is the case where they cannot be: /for-vendors sends
  // `from=/portal&back=/for-vendors`, because /portal bounces a signed-out
  // visitor back to /for-vendors - so a back link pointing at `from` would have
  // returned
  // the visitor to this very screen. Both are validated by the same sanitizer.
  const searchParams = useSearchParams();
  const rawFrom = searchParams.get("from");
  const rawBack = searchParams.get("back");
  const backHref =
    sanitizeSignInDestination(rawBack) ??
    sanitizeSignInDestination(rawFrom) ??
    "/explore";

  // A vendor arriving from /for-vendors is signing in for a different reason than
  // a couple saving a venue, and the generic copy is what made the old
  // link-straight-to-login flow read as "sign up for what?".
  const isVendorIntent = (rawFrom ?? "").startsWith("/portal");

  // Already signed in? There is nothing to do on this screen, so go where the
  // caller was headed. This is what lets a CTA point here unconditionally: the
  // /for-vendors buttons cannot know who is reading (the page is static), and
  // without this a signed-in vendor who found /for-vendors in search would be
  // asked to log in again.
  //
  // Deliberately NOT a blocking check - the form renders immediately for the
  // common signed-out case and only a live session triggers the bounce.
  // getClaims() verifies the JWT locally, so this costs no Auth round trip.
  // Runs once on mount, so it cannot fire against the session the OTP step
  // itself just created.
  const router = useRouter();
  useEffect(() => {
    let active = true;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getClaims();
      if (!active || !data?.claims?.sub) return;
      router.replace(sanitizeSignInDestination(rawFrom) ?? "/explore");
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The back link and brand wrap BOTH steps. The code step used to return a bare
  // Card, which dropped the only link off this screen — combined with the
  // rehydrate reopening that step on launch, someone with an undelivered code
  // had no way back to the app at all.
  return (
    <div className="flex w-full flex-col items-center gap-5">
      {/* Back to wherever the guest came from (Explore by default) */}
      <div className="w-full">
        <Link
          href={backHref}
          onClick={() => {
            // Leaving the login screen abandons the code step, so drop the
            // pending address too — otherwise returning to /login reopens a
            // code entry the person has already walked away from.
            clearPendingOtpEmail();
          }}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {backHref === "/explore"
            ? "Back to explore"
            : backHref === "/for-vendors"
              ? "Back to vendor info"
              : "Back"}
        </Link>
      </div>

      {/* Brand */}
      <BrandLockup orientation="vertical" size="lg" showDomain showTagline />

      <SignInForm
        variant="page"
        returnTo={rawFrom}
        isVendorIntent={isVendorIntent}
      />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
