"use client";

import { useEffect, useState } from "react";
import { Mail, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { OtpCodeForm } from "@/components/auth/otp-code-form";
import { createClient } from "@/lib/supabase/client";
import {
  clearPendingOtpEmail,
  getPendingOtpEmail,
  setPendingOtpEmail,
} from "@/lib/auth/pending-otp";
import {
  POST_SIGNIN_INTENT_COOKIE,
  sanitizeSignInDestination,
} from "@/lib/auth/post-signin-redirect";
import { useIsStandalone } from "@/lib/use-standalone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// On `/login` the form is a card on the page; in the overlay the dialog is the
// card, and its title and description have to be the dialog's own so screen
// readers announce them.
const PARTS = {
  page: {
    Frame: Card,
    Header: CardHeader,
    Title: CardTitle,
    Description: CardDescription,
    Content: CardContent,
  },
  dialog: {
    Frame: DialogFrame,
    Header: DialogHeader,
    Title: DialogTitle,
    Description: DialogDescription,
    Content: "div",
  },
} as const;

function DialogFrame({ children }: React.ComponentProps<"div">) {
  return <div className="flex min-w-0 flex-col gap-4">{children}</div>;
}

/**
 * Email, then the emailed code. Shared by the `/login` page and the sign-in
 * overlay so the two cannot drift.
 */
export function SignInForm({
  variant,
  returnTo,
  isVendorIntent = false,
}: {
  variant: keyof typeof PARTS;
  /** Where sign-in lands. Validated here; null leaves any stored one alone. */
  returnTo: string | null;
  isVendorIntent?: boolean;
}) {
  const { Frame, Header, Title, Description, Content } = PARTS[variant];
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  // Inside an installed PWA the emailed link is the one path that cannot work
  // (it opens in the browser, a separate cookie jar), so the code leads there.
  const isStandalone = useIsStandalone();

  // Reopen the code screen if a code is still outstanding. Reading the email
  // means leaving the app, and a backgrounded PWA is often killed — so coming
  // back to a blank form with a code in hand is the common case, not the edge.
  useEffect(() => {
    const t = setTimeout(() => {
      const pending = getPendingOtpEmail();
      if (!pending) return;
      setEmail(pending);
      setSent(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    setLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          // Inert with the current template, which renders {{ .SiteURL }}
          // /auth/callback itself and never reads {{ .RedirectTo }}. Kept
          // because it is what a template switched to {{ .ConfirmationURL }}
          // would read — changing one without the other changes nothing.
          emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
        },
      });

      if (error) {
        toast.error(error.message ?? "Something went wrong. Please try again.");
        return;
      }

      setPendingOtpEmail(email);
      // Stash where to land after sign-in (e.g. /portal for a vendor verifying
      // their business). Both completions — the emailed code and the emailed
      // link — read this cookie back; the query-string `from` cannot survive the
      // browser-verify → /auth/post-signin hop on its own. Scoped to the OTP's
      // own ~1h life, cleared once consumed.
      const dest = sanitizeSignInDestination(returnTo);
      if (dest) {
        document.cookie = `${POST_SIGNIN_INTENT_COOKIE}=${encodeURIComponent(dest)}; path=/; max-age=3600; samesite=lax`;
      }
      setSent(true);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return sent ? (
    <Frame className="w-full">
      <Header>
        <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-primary/10">
          <Mail className="size-5 text-primary" />
        </div>
        <Title>Check your email</Title>
        <Description>
          We sent a sign-in code to <strong>{email}</strong>. Enter it below
          to sign in — it expires in 1 hour.
        </Description>
      </Header>
      <Content className="flex flex-col gap-4">
        <OtpCodeForm
          email={email}
          // Back to the email field with the address still in it, so a typo
          // is a correction rather than a retype.
          onBack={() => {
            clearPendingOtpEmail();
            setSent(false);
          }}
        />

        {/* The email also carries a link. In a browser it is the easier
            path, so say so; in the installed app it signs you in somewhere
            you cannot see, so warn instead of offering it. */}
        <p className="text-center text-xs text-muted-foreground">
          {isStandalone
            ? "The email also has a link, but it opens in your browser and will not sign you in here — use the code."
            : "The same email also has a sign-in link, if you would rather tap that."}
        </p>
      </Content>
    </Frame>
  ) : (
    <Frame className="w-full">
      <Header>
        <Title className="text-xl">
          {isVendorIntent
            ? "Sign in to verify your business"
            : "Log in or create an account"}
        </Title>
        <Description>
          Enter your email and we&apos;ll send you a sign-in code — no
          password needed. New here? The same code creates your account
          {isVendorIntent
            ? ", and it is the same account couples use."
            : "."}
        </Description>
      </Header>
      <Content>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sign-in-email">Email</Label>
            <Input
              id="sign-in-email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Sending…
              </>
            ) : (
              "Send sign-in code"
            )}
          </Button>
        </form>
      </Content>
    </Frame>
  );
}
