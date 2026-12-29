"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Plus, Bookmark } from "lucide-react";
import { announceAddTap } from "@/lib/add-recon-tap";
import { isModifiedClick, openSignIn } from "@/lib/auth/sign-in-dialog";
import { isKnownGuest } from "@/lib/viewer";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/explore", label: "Explore", icon: Search },
  { href: "/hub", label: "Planning Hub", icon: Bookmark },
] as const;

export function BottomNav() {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <nav className="sticky bottom-0 z-20 border-t border-champagne/70 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="relative mx-auto grid w-full max-w-[520px] grid-cols-3 items-center px-2 py-2">
        <NavItem {...TABS[0]} active={isActive(TABS[0].href)} />

        <div className="flex justify-center">
          <Link
            href="/add"
            aria-label="Add recon"
            // Already on the form: a link to the same page would do nothing (or
            // drop the vendor from the URL), so let the form answer the tap.
            onClick={(e) => {
              if (isModifiedClick(e) || pathname !== "/add") return;
              e.preventDefault();
              announceAddTap();
            }}
            className="-mt-7 flex h-14 w-14 items-center justify-center rounded-full border-4 border-background bg-[#1D9E75] text-white shadow-sm transition active:scale-95"
          >
            <Plus className="h-6 w-6" />
          </Link>
        </div>

        {/* The hub needs an account: ask over this page instead of letting its
            server redirect swap in the full-screen login. */}
        <NavItem
          {...TABS[1]}
          active={isActive(TABS[1].href)}
          onClick={(e) => {
            if (isModifiedClick(e) || !isKnownGuest()) return;
            e.preventDefault();
            openSignIn({ returnTo: TABS[1].href, source: "hub" });
          }}
        />
      </div>
    </nav>
  );
}

function NavItem({
  href,
  label,
  icon: Icon,
  active,
  onClick,
}: {
  href: string;
  label: string;
  icon: typeof Search;
  active: boolean;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "flex flex-col items-center gap-1 py-1 text-xs transition-colors",
        active ? "text-[#0F6E56]" : "text-muted-foreground",
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
    </Link>
  );
}
