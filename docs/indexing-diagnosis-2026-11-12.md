# Indexing diagnosis: primelocalgrowth.com (2026-11-12)

Source: Search Console (sc-domain, Page indexing, last update 11/8/26) + repo + live curl. Read-only; nothing changed.

## Headline

- The "~50 pages" is not 50 real pages. The site has 15 sitemap URLs (`public/sitemap.xml`) and ~15 real Astro pages. The 31 "not indexed" are mostly URL variants and dead legacy URLs that SHOULD not be indexed.
- 19 indexed vs 15 sitemap URLs means roughly all real content pages are indexed. Only 1 real page is stuck: `/gbp-scorecard`.
- The 3-clicks problem is NOT an indexing problem. It is a ranking/authority/brand problem (new site, almost no backlinks, no branded-search distinctness). Fixing indexing hygiene yields cleanliness, not traffic.

## Not-indexed reasons (31)

| # | Reason | Count | URLs | Root cause | Fix | Impact | Code change? |
|---|---|---|---|---|---|---|---|
| 1 | Page with redirect | 11 | `http://primelocalgrowth.com/`, `https://primelocalgrowth.com/`, `http://www.../`, `/live-oak-local-seo`, `/local-seo`, `/selma-google-business-profile`, `/review-growth`, `/schertz-google-business-profile`, `/google-business-profile-ranking-2026`, `primelocalgrowth.com/san-antonio-barbershop-google`, `.../san-antonio-plumber-google` | Intentional. Apex/http redirect to https://www; retired pages 301 to `/services` or `/service-area` via `vercel.json`. | None required. Optional: make apex->www a 308 (see #6 below). Do not click Validate Fix; the status never clears while the redirect exists. | None on traffic. Count shrinks as Google drops old URLs. | No |
| 2 | Not found (404) | 7 | `/austin-hvac-google`, `/san-antonio-dental-google`, `/austin-hair-salon-google`, `/austin-barbershop-google`, `/dallas-barbershop-google`, `/houston-plumber-google`, `/playbooks` | Legacy URLs. Six have 301 rules in `vercel.json` that were added AFTER Google's last crawl (crawled Jun-Oct). `/playbooks` still returns 404 live. | Verify the six now 301 (they are in `vercel.json`); Google will re-crawl and move them to "Page with redirect". Add `/playbooks` -> `/services` 301 only if it ever had inbound links; otherwise leave the 404. | Low. Clears noise; recovers any stray link equity. | Optional (1 redirect line) |
| 3 | Alternate page with proper canonical | 4 | `/san-antonio-barbershop-google`, `/san-antonio-plumber-google` (+ `.html` variants), www | Old pages whose canonical pointed elsewhere (crawled May). They now 308/301 away; data is stale. | None. Self-resolves on re-crawl. | None | No |
| 4 | Blocked by robots.txt | 3 | `/gbp-access`, `/premium`, `/acquire` | Intentional: `robots.txt` Disallows them and they carry noindex. | None. Note: robots Disallow + noindex conflict; Google cannot see the noindex, but the block keeps them out anyway. Fine. | None | No |
| 5 | Crawled, currently not indexed | 6 | `/robots.txt`, `/newsletter`, `/gbp-scorecard`, `/acquire`, `apex /san-antonio-plumber-google.html`, `apex /san-antonio-barbershop-google.html` | Mostly junk/intentional: robots.txt (never indexed), `/newsletter` (noindex file), `/acquire`, old `.html` variants. **`/gbp-scorecard` is the only real miss**: 200, self-canonical, in sitemap, last crawled Jun 24 (stale), thin interlinking (not linked from homepage; footer only). | Link `/gbp-scorecard` from homepage + `/free-visibility-audit` + services with descriptive anchors, add unique copy/FAQ, then Request Indexing (Adam, manually). | Small but real: it is a lead tool page. | Yes (internal links + content) |
| 6 | Excluded by noindex | 0 | n/a | Noindex files exist (`acquire`, `gbp-access`, `newsletter`, `premium`, `welcome-video`) but are mostly caught earlier by robots/redirect reasons. | None | None | No |

Summary: of 31, ~29 are intentional or stale-and-self-healing, 1 real (`/gbp-scorecard`), 1 housekeeping (`/playbooks`).

## Other findings from repo and live checks

- Canonical host: apex returns **307 Temporary** to `https://www`; http apex -> https apex is 308. Chain is `http://apex` -> `https://apex` -> `https://www`. Fix: set apex->www as a permanent (308/301) redirect in the Vercel domain settings (dashboard, not code) and avoid the double hop. Impact: consolidates signals, removes 3 "Page with redirect" variants over time. Needs Vercel dashboard change, not repo change.
- Sitemap and canonicals are correct and consistently use https://www. robots.txt is clean and references the www sitemap. No noindex on any live content page. No blanket X-Robots-Tag.
- `/f/*` tracking redirects are temporary (307) and not in the sitemap or GSC. No indexing risk. If any `/f/` URL is ever linked publicly and crawled, add `Disallow: /f/` to robots.txt (not needed now).
- Vercel limits: no change here touches `api/`; the 12-function cap and `cleanUrls` rules are untouched. Any redirect additions go in `vercel.json` `redirects` (cleanUrls: no `.html` in sources).
- Sitemap `lastmod` values are old (Jun-Aug for most pages) and some changed pages (pricing repriced 11/1) are not bumped. Fix: regenerate lastmod at build from git dates. Code change, low impact.
- No GSC Core Web Vitals data: traffic too low for CrUX. Not a problem.

## Why only 3 clicks (the real issue)

1. Impressions are tiny (chart peaks ~60/day). Little authority, few backlinks, no local citations pointing at the domain.
2. Pages target generic head terms ("local SEO", "Google Business Profile") against huge competitors; the targeted city pages were deleted and 301'd to a single `/service-area`.
3. Brand query is ambiguous (see below), so even searches for the name do not reliably land on the site.

Recommended (needs Adam's approval, in impact order):
1. Build 2-3 genuinely distinct local pages (Cibolo, Schertz, New Braunfels GBP/local SEO with real examples) instead of one `/service-area`. Code + content. Highest traffic potential; the deleted ones were thin duplicates so these must be unique.
2. Earn links/citations: GBP website field, Cibolo/Schertz chambers, Facebook page, Cibolo Watch footer link, client sites. No code.
3. Internal linking cleanup incl. `/gbp-scorecard`. Code.
4. Apex 301 and `lastmod` fixes. Dashboard + small code.

## Brand risk: primelocal.com

Branded results include an unrelated company (primelocal.com). Current state: JSON-LD has `ProfessionalService` + `LocalBusiness` with telephone and address, but **no `sameAs`, no `Organization`/`WebSite` node with `name`/`alternateName`/`logo`**. Fixes:

- Add `sameAs` to the existing JSON-LD (GBP profile URL via the g.page link, Facebook page, LinkedIn, Instagram, Cibolo Watch if appropriate). Code change in layout/index.
- Add a `WebSite` node with `name: "Prime Local Growth"` and `alternateName: ["PLG", "Prime Local Growth Cibolo TX"]`.
- Always pair the brand with geography in titles, H1, GBP name/description, and social bios: "Prime Local Growth | Cibolo, TX" so entity association to Cibolo/San Antonio forms. Keep NAP identical everywhere (name, address/service area, phone +1 210 646 1436) across GBP, Facebook, Bing Places, Apple Business Connect, chamber and directory listings.
- Verify the GBP lists the www URL and that the GBP is verified and ranking for the brand name; branded searches with "Cibolo" should show the Knowledge Panel.
- Link the domain from every owned profile (Facebook, Cibolo Watch, LinkedIn) using the exact brand name as anchor.
- Do not rename; differentiation by geography and entity signals is cheaper.

## Fixes needing code changes

- Schema `sameAs` + `WebSite`/`Organization` (small)
- Internal links to `/gbp-scorecard` (small)
- New local pages (medium)
- `lastmod` automation (small)
- Optional `/playbooks` redirect (one line)

Dashboard-only: apex->www permanent redirect in Vercel domains.
Manual in GSC (Adam): Request Indexing for `/gbp-scorecard` after changes; do NOT validate fix on redirect/404 groups.
