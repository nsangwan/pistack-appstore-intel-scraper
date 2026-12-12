# PiStack Apple App Store Metadata & Reviews Intelligence Scraper — Specification

## 1. Product Goal & Wedge
A fast, pure-HTTP, zero-CAPTCHA Apify Pay-Per-Event (PPE) Actor using Apple's official public iTunes Search, Lookup, and RSS Customer Reviews JSON endpoints to extract App Store search rankings, full app metadata (pricing, ratings, version history, bundle ID, genres, screenshots, developer info), and paginated customer reviews with deterministic sentiment/rating/version analytics.

**Pricing:** `$0.80 / 1,000 items` (`$0.0008` per `item-extracted` PPE event, `$0.001` `actor-start`) — beating `automation-lab/apple-app-store-scraper` (`$3.40/1k`, 314 u30) while combining both App Metadata + Reviews in one clean AI-agent-ready Actor!

## 2. Official Public Apple JSON Endpoints (Zero CAPTCHA, Zero Proxy)
1. **App Search:** `GET https://itunes.apple.com/search?term={q}&country={cc}&entity=software&limit={limit}`
2. **App Lookup (by Track ID or Bundle ID):** `GET https://itunes.apple.com/lookup?id={ids}&country={cc}` or `?bundleId={bundles}&country={cc}` (also parses `apps.apple.com/{cc}/app/.../id{trackId}` URLs automatically!).
3. **App Reviews RSS (up to 10 pages × 50 = 500 recent reviews per country/app):**
   `GET https://itunes.apple.com/{cc}/rss/customerreviews/page={1..10}/id={trackId}/sortby={mostRecent|mostHelpful}/json`

## 3. Modes (`mode` in `.actor/input_schema.json`)
- `search`: Search apps by `searchTerms[]`, optionally fetch reviews per matched app (`includeReviews`).
- `apps`: Fetch detailed app metadata for `appIdsOrUrls[]` (accepts numeric track IDs, `apps.apple.com/.../id...` URLs, or bundle IDs), across one or more `countries[]` (`["us"]` default).
- `reviews`: Fetch customer reviews for `appIdsOrUrls[]` across `countries[]`, filterable by `minRating`, `maxRating`, `onlyLowRatings` (1–2★ pain-point mining!), `keywordFilter`, `maxReviewsPerApp`.

## 4. Normalized Outputs
- **App record (`recordType: "app"`):** `id`, `recordType`, `country`, `trackId`, `bundleId`, `name`, `sellerName`, `artistId`, `primaryGenre`, `genres[]`, `price`, `formattedPrice`, `currency`, `averageUserRating`, `userRatingCount`, `version`, `releaseDate`, `currentVersionReleaseDate`, `releaseNotes`, `minimumOsVersion`, `fileSizeBytes`, `contentAdvisoryRating`, `trackViewUrl`, `iconUrl`, `screenshotUrls[]`, `description`, `scrapedAt`.
- **Review record (`recordType: "review"`):** `id`, `recordType`, `country`, `appId`, `appName`, `reviewId`, `author`, `title`, `content`, `rating`, `version`, `voteSum`, `voteCount`, `updatedAt`, `scrapedAt`.

## 5. PPE Billing, Tests & Smoke Verification
- Charge `actor-start` (1) and `item-extracted` per pushed item via `Actor.pushData(batch, 'item-extracted')`, immediately halting on `eventChargeLimitReached`.
- Write `SUMMARY` KV record with apps/reviews extracted, average rating, low-rating share, and errors.
- TypeScript strict ESM, Node 22, `Dockerfile` (`FROM apify/actor-node:22`), `.actor/{actor.json,input_schema.json,output_schema.json,dataset_schema.json,pay_per_event.json}`, full Vitest suite, live `npm run smoke` (against real Apple IDs like `389801252` or `835599320` or `544007664`), and conversion-focused `README.md`.
