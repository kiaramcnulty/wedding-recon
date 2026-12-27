/**
 * Absolute base for canonical URLs, sitemap entries, and social image URLs.
 *
 * Social crawlers (iMessage, X, Facebook) require absolute image URLs, and a
 * sitemap must list absolute ones, so both resolve against this. Set
 * NEXT_PUBLIC_SITE_URL per environment; production is the fallback.
 */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://weddingrecon.com";

/**
 * The brand share image, `app/opengraph-image.png`, at the path Next serves it.
 *
 * Next attaches that file-convention image only to pages that inherit the
 * root openGraph untouched. Metadata merges SHALLOWLY, so a page that sets its
 * own `openGraph` (a title, an og:url) replaces the whole object and the image
 * goes with it: vendor pages and /for-vendors shipped with no og:image at all,
 * and shared links previewed without a picture (found 2026-11-19). So every
 * page that sets `openGraph` passes `images: [SHARE_IMAGE]` -- pinned by
 * scripts/test-canonicals.mjs. Width and height are the PNG size; update
 * them if the file is replaced.
 */
export const SHARE_IMAGE = {
  url: "/opengraph-image.png",
  width: 1200,
  height: 630,
  alt: "Wedding Recon",
};
