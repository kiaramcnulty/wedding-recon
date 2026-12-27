import type { Metadata } from "next";

import { SHARE_IMAGE } from "@/lib/site";

/**
 * Metadata for Explore. It lives in a layout because the page is a Client
 * Component, which cannot export metadata.
 *
 * The canonical is the reason this file exists. Explore reads its query string
 * (`?types=<type>`, `?restore=1`) in the browser, so every variant serves
 * byte-identical HTML. The landing page links to ten `/explore?types=<type>`
 * URLs and the vendor pages link back to `/explore?restore=1`, so Google found
 * a dozen copies of one page with no canonical between them and reported them
 * as "Duplicate without user-selected canonical" (Search Console, 2026-11-19).
 * Pointing them all at `/explore` folds them into one indexed page. If Explore
 * ever renders different content per query on the SERVER, revisit this.
 */
const TITLE = "Explore wedding vendors";
const DESCRIPTION =
  "Find Colorado wedding venues, photographers, caterers and more on a map, with real price quotes and notes from couples.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/explore" },
  // Replaces the root layout openGraph whole (Next merges metadata shallowly),
  // so siteName, type and the share image are restated here. See SHARE_IMAGE.
  openGraph: {
    type: "website",
    siteName: "Wedding Recon",
    title: `${TITLE} · Wedding Recon`,
    description: DESCRIPTION,
    url: "/explore",
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${TITLE} · Wedding Recon`,
    description: DESCRIPTION,
  },
};

export default function ExploreLayout({ children }: { children: React.ReactNode }) {
  return children;
}
