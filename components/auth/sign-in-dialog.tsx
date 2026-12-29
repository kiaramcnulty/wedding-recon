"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

import { SignInForm } from "@/components/auth/sign-in-form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { clearPendingOtpEmail, getPendingOtpEmail } from "@/lib/auth/pending-otp";
import {
  closeSignIn,
  openSignIn,
  registerSignInHost,
  useSignInRequest,
} from "@/lib/auth/sign-in-dialog";
import { takeWelcomeResume } from "@/lib/search/welcome-resume";
import { createClient } from "@/lib/supabase/client";

/**
 * The sign-in overlay, mounted once in the (app) layout and opened with
 * `openSignIn()`. Same form as `/login`, over the page the guest was on.
 */
export function SignInDialog() {
  const request = useSignInRequest();
  const pathname = usePathname();

  useEffect(() => registerSignInHost(), []);

  // The browser back button leaves the page the overlay was about.
  useEffect(() => () => closeSignIn(), [pathname]);

  // Reopen the code step after a reload. Reading the email means leaving the
  // app, and phones often discard a backgrounded page; the overlay has no URL
  // of its own to restore, so without this they return holding a code with
  // nowhere to type it. /add decides for itself, since there the pending
  // address may belong to a recon draft.
  useEffect(() => {
    if (window.location.pathname.startsWith("/add") || !getPendingOtpEmail()) return;
    let active = true;
    (async () => {
      const { data } = await createClient().auth.getClaims();
      if (!active) return;
      // Finished through the emailed link: the code is spent.
      if (data?.claims?.sub) clearPendingOtpEmail();
      else openSignIn({ returnTo: null, source: "resume" });
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open, details) => {
        if (open) return;
        // A stray tap beside the card must not throw away a code on its way.
        if (details.reason === "outside-press" && getPendingOtpEmail()) return;
        // Dismissing abandons the sign-in, so nothing should resume from it.
        clearPendingOtpEmail();
        takeWelcomeResume();
        closeSignIn();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <SignInForm variant="dialog" returnTo={request?.returnTo ?? null} />
      </DialogContent>
    </Dialog>
  );
}
