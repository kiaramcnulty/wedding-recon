"use client";

import { Popover } from "@base-ui/react/popover";
import { VerifiedBadge } from "@/components/vendor/verified-badge";

const MESSAGE =
  "Verified listings have been claimed by the business. Verified listings typically have faster response times and more accurate, up to date details.";

/**
 * The vendor-page header's verified pill: tapping it explains what verified
 * means. Vendor page only -- on cards the pill sits inside the card's own link,
 * so it stays the plain `VerifiedBadge` there.
 */
export function VerifiedBadgePopover() {
  return (
    <Popover.Root>
      {/* The ::after widens the tap area past the pill's ~20px height. */}
      <Popover.Trigger className="relative inline-flex shrink-0 cursor-pointer rounded-full outline-none transition-opacity after:absolute after:-inset-2 hover:opacity-90 focus-visible:ring-2 focus-visible:ring-verified focus-visible:ring-offset-2">
        <VerifiedBadge />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="z-50"
        >
          <Popover.Popup
            aria-label="About verified listings"
            className="w-[260px] rounded-lg bg-popover px-3 py-2 text-xs leading-relaxed text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            <Popover.Description>{MESSAGE}</Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
