/**
 * Meta (Facebook/Instagram) pixel: ONE event, a PageView when a couple-facing
 * public page finishes loading. It exists so an ad campaign can optimize for
 * "landing page views" instead of raw taps, and nothing more. The privacy
 * policy (app/privacy/page.tsx) describes exactly this, so widening it (new
 * events, new pages, advanced matching) means updating the policy too.
 *
 * Kept narrow on purpose:
 *  - `autoConfig: false` stops Meta from scraping button clicks and page
 *    metadata by itself.
 *  - `disablePushState` stops it re-firing on client-side navigations, so
 *    moving on to the Hub, sign-in or the vendor portal reports nothing.
 *  - The production hostname is the switch, so local dev and Vercel previews
 *    never pollute the ad account.
 *
 * The pixel id is public (it ships in the page), so it is a constant, not env.
 */
const META_PIXEL_ID = "1517618217174878";
const PRODUCTION_HOST = "www.weddingrecon.com";

/** Pages an ad can land on. Sign-in, Hub, Add Recon and the portal are not. */
export function isMetaPixelPage(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/explore" ||
    pathname === "/start" ||
    pathname.startsWith("/start/") ||
    pathname.startsWith("/vendor/")
  );
}

type Fbq = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: Fbq;
  loaded: boolean;
  version: string;
  disablePushState: boolean;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

/** Loads the pixel and reports this page load. A no-op off production. */
export function initMetaPixel(): void {
  if (window.location.hostname !== PRODUCTION_HOST) return;
  if (!isMetaPixelPage(window.location.pathname)) return;
  if (window.fbq) return;

  // Meta's standard queueing stub: calls made before fbevents.js arrives are
  // queued on it and replayed by the library.
  const fbq = ((...args: unknown[]) => {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  }) as Fbq;
  fbq.queue = [];
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.disablePushState = true;
  window.fbq = fbq;
  window._fbq = fbq;

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);

  fbq("set", "autoConfig", false, META_PIXEL_ID);
  fbq("init", META_PIXEL_ID);
  fbq("track", "PageView");
}
