#!/usr/bin/env node
/**
 * Every static page in the sitemap names itself canonical.
 *
 *   node scripts/test-canonicals.mjs
 *
 * Search Console flagged "Duplicate without user-selected canonical" on
 * 2026-11-19. The cause: /explore had no canonical, reads its query string in
 * the browser, and is linked as /explore?types=<type> (ten landing links) and
 * /explore?restore=1 (the vendor back link), so a dozen URLs served identical
 * HTML with nothing saying which one counts. Any sitemap page without a
 * canonical has the same exposure the first time someone links it with a UTM
 * tag, so this pins the rule for all of them rather than just Explore.
 *
 * Static check over the source, not a build: for each static route in
 * app/sitemap.ts, the page.tsx or layout.tsx in THAT route segment must declare
 * `canonical: "<route>"`. A canonical in a parent layout does not count -- it
 * would be inherited by every child page, which is its own duplicate bug.
 * Vendor pages are dynamic and set theirs from vendorPath() in generateMetadata.
 *
 * Also pins that the root layout sets no og:url: it is inherited by every page
 * without its own openGraph, and a root og:url of "/" made all of them claim
 * to be the homepage.
 *
 * And that every page or layout below the root that sets `openGraph` passes
 * SHARE_IMAGE (lib/site.ts). Next merges metadata shallowly, so a nested
 * openGraph drops the root file-convention og:image -- vendor pages and
 * /for-vendors were live with no share image because of it.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = join(ROOT, "app");

let pass = 0,
  fail = 0;
function check(name, ok, detail = "") {
  if (ok) pass++;
  else {
    fail++;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

/** Every page.tsx / layout.tsx under app/. */
function routeFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "page.tsx" || name === "layout.tsx") out.push(full);
    }
  };
  walk(APP);
  return out;
}

/** Route path -> directory holding its page.tsx, with (group) segments dropped. */
function routeDirs() {
  const out = new Map();
  for (const file of routeFiles()) {
    if (!file.endsWith(`${sep}page.tsx`)) continue;
    const dir = dirname(file);
    const segs = relative(APP, dir)
      .split(sep)
      .filter((s) => s && !/^\(.*\)$/.test(s));
    out.set(`/${segs.join("/")}`, dir);
  }
  return out;
}

const sitemap = readFileSync(join(APP, "sitemap.ts"), "utf8");
const staticRoutes = [...sitemap.matchAll(/url:\s*`\$\{SITE_URL\}(\/[^`$]*)`/g)].map((m) => m[1]);
check("sitemap static routes were found", staticRoutes.length >= 5, `found ${staticRoutes.length}`);
check("sitemap lists /explore", staticRoutes.includes("/explore"));

const dirs = routeDirs();
for (const route of staticRoutes) {
  const dir = dirs.get(route);
  check(`${route} has a page.tsx`, !!dir);
  if (!dir) continue;
  const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declares = new RegExp(`canonical:\\s*["'\`]${escaped}["'\`]`);
  const files = ["page.tsx", "layout.tsx"].map((f) => join(dir, f)).filter(existsSync);
  const hit = files.some((f) => declares.test(readFileSync(f, "utf8")));
  // A Client Component page cannot export metadata, so point at a layout.
  const clientPage = /^\s*["']use client["']/.test(readFileSync(join(dir, "page.tsx"), "utf8"));
  const target = join(dir, clientPage ? "layout.tsx" : "page.tsx");
  check(
    `${route} declares canonical "${route}"`,
    hit,
    `add alternates: { canonical: "${route}" } to ${relative(ROOT, target)}${clientPage ? " (the page is a Client Component)" : ""}`,
  );
}

const rootLayout = readFileSync(join(APP, "layout.tsx"), "utf8");
const og = rootLayout.match(/openGraph:\s*\{([^}]*)\}/);
check("root layout has an openGraph block", !!og);
check("root layout openGraph sets no url", !!og && !/^\s*url:/m.test(og[1]));
check("root layout sets no canonical", !/canonical:/.test(rootLayout));

// app/layout.tsx and app/page.tsx share a segment with app/opengraph-image.png,
// which Next attaches there regardless; everything deeper must restate it.
const rootSegment = new Set([join(APP, "layout.tsx"), join(APP, "page.tsx")]);
let nested = 0;
for (const file of routeFiles()) {
  if (rootSegment.has(file)) continue;
  const src = readFileSync(file, "utf8");
  if (!/openGraph:\s*\{/.test(src)) continue;
  nested++;
  check(
    `${relative(ROOT, file)} passes SHARE_IMAGE with its openGraph`,
    /images:\s*\[\s*SHARE_IMAGE\s*\]/.test(src),
    "add images: [SHARE_IMAGE] (from @/lib/site) to the openGraph object",
  );
}
check("found the nested openGraph pages", nested >= 3, `found ${nested}`);

console.log(`canonicals: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
