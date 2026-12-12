# PiStack Apple App Store Metadata & Reviews Intelligence Scraper

Track keyword rankings, compare iOS app listings across countries, and find the customer complaints that matter for your next release. PiStack returns structured JSON from Apple’s public iTunes Search, Lookup, and Customer Reviews RSS APIs. It runs over HTTP without a browser, proxy, or Apple API key.

## Start with a review run

This example pulls up to 25 one- and two-star YouTube reviews per country that mention “ads” in their title or body. In the Apify Console, paste it into the Actor’s JSON input and select **Start**.

```json
{
  "mode": "reviews",
  "appIdsOrUrls": ["https://apps.apple.com/us/app/youtube/id544007664"],
  "countries": ["us", "gb"],
  "onlyLowRatings": true,
  "keywordFilter": "ads",
  "maxReviewsPerApp": 25
}
```

| Mode | Required input | What you get |
| --- | --- | --- |
| `search` | `searchTerms` | One app row per result and query, with a one-based `searchRank` for that storefront. Set `includeReviews: true` to add reviews once per app and country. |
| `apps` | `appIdsOrUrls` | One metadata row per app and country, with storefront pricing, ratings, genres, developer details, current release notes, and screenshots. |
| `reviews` | `appIdsOrUrls` | Only customer review rows, with star ratings, reviewed version, helpfulness votes, and timestamps. |

App identifiers can be numeric strings such as `"544007664"`, App Store URLs, or bundle IDs such as `"com.google.ios.youtube"`. The `countries` input selects the storefronts and defaults to `["us"]`. In search mode, `searchLimit` defaults to 20 and supports 1–200 results per term and country.

Review filters use inclusive `minRating` and `maxRating` values of 1–5. `onlyLowRatings` restricts that range to 1–2 stars. `keywordFilter` matches a case-insensitive substring in either the review title or body. `reviewSort` accepts `mostRecent` (default) and `mostHelpful`. `maxReviewsPerApp` defaults to 50 matching reviews per app and country. Apple’s RSS window is up to 10 pages and 500 reviews, so filtered runs can return fewer matches. Version analysis covers the current iTunes release and historical versions present in the returned review feed.

## Pricing

PiStack costs **$0.80 per 1,000 app or review rows**, plus **$0.001 per run**. A run that saves 1,000 rows totals **$0.801**.

| Event | PiStack | Automation Lab Apple App Store Scraper, Free plan |
| --- | ---: | ---: |
| Start one run | $0.001 | $0.005 |
| Save 1,000 app rows | $0.80 | $3.45 |
| Save 1,000 review rows | $0.80 | $1.15 |

The project spec’s comparison used a $3.40 per 1,000 item snapshot. The table uses the competitor’s published Free-plan rates. Its paid plans have different rates. [Automation Lab pricing](https://apify.com/automation-lab/apple-app-store-scraper)

Set a maximum run cost in Apify before starting. PiStack saves results in batches, stops extraction when the budget is exhausted, and records `chargeLimitReached` in the run summary.

## Output

The default Apify dataset contains `app` and `review` records. These illustrative examples show the shape of a search result and a customer review.

```json
[
  {
    "id": "app:us:123456789:search:notes",
    "recordType": "app",
    "country": "us",
    "trackId": 123456789,
    "bundleId": "com.example.notes",
    "name": "Example Notes",
    "sellerName": "Example Software",
    "artistId": 111222333,
    "primaryGenre": "Productivity",
    "genres": ["Productivity"],
    "price": 0,
    "formattedPrice": "Free",
    "currency": "USD",
    "averageUserRating": 4.6,
    "userRatingCount": 1000,
    "version": "3.2.0",
    "releaseDate": "2024-04-01T00:00:00Z",
    "currentVersionReleaseDate": "2026-01-14T00:00:00Z",
    "releaseNotes": "Improved offline sync.",
    "minimumOsVersion": "16.0",
    "fileSizeBytes": 18740000,
    "contentAdvisoryRating": "4+",
    "trackViewUrl": "https://apps.apple.com/us/app/example-notes/id123456789",
    "iconUrl": "https://example.com/icon.png",
    "screenshotUrls": ["https://example.com/screenshot.png"],
    "description": "Write and sync notes across your devices.",
    "searchTerm": "notes",
    "searchRank": 3,
    "scrapedAt": "2026-01-15T10:30:00.000Z"
  },
  {
    "id": "review:us:123456789:901234567",
    "recordType": "review",
    "country": "us",
    "appId": 123456789,
    "appName": "Example Notes",
    "reviewId": "901234567",
    "author": "Example reviewer",
    "title": "Sync hangs offline",
    "content": "My notes take a long time to sync after reconnecting.",
    "rating": 2,
    "version": "3.2.0",
    "voteSum": 1,
    "voteCount": 1,
    "updatedAt": "2026-01-15T09:20:00Z",
    "scrapedAt": "2026-01-15T10:30:00.000Z"
  }
]
```

The default key-value store’s `SUMMARY` record contains row counts, rating distribution, and review statistics by version. `lowRatingShare` is the fraction of saved reviews rated one or two stars. Average rating and low-rating share are `null` when no reviews were saved. Recoverable Apple errors appear with the affected storefront, target, and page where applicable.

```json
{
  "appsExtracted": 1,
  "reviewsExtracted": 1,
  "averageRating": 2,
  "lowRatingShare": 1,
  "ratingDistribution": { "1": 0, "2": 1, "3": 0, "4": 0, "5": 0 },
  "reviewsByVersion": [
    { "version": "3.2.0", "reviewCount": 1, "averageRating": 2, "lowRatingShare": 1 }
  ],
  "chargeLimitReached": false,
  "errors": []
}
```

## Use from an MCP client

After deploying the Actor, replace `YOUR_APIFY_USERNAME` with its owner’s Apify username. Add this server to an MCP client that supports remote HTTP and complete Apify’s OAuth sign-in. [Apify MCP setup](https://docs.apify.com/mcp)

```json
{
  "mcpServers": {
    "pistack": {
      "url": "https://mcp.apify.com?tools=YOUR_APIFY_USERNAME/pistack-appstore-intel-scraper"
    }
  }
}
```

Call the Actor tool with the review input above. Read its returned dataset ID with `get-dataset-items` and use `get-key-value-store-record` with the returned store ID and key `SUMMARY` for the analytics.

## Local development and publishing

Use Node 22. The smoke script starts the Actor with temporary local storage, calls Apple live, and verifies app metadata, review records, search rank, and summary counts.

```bash
npm ci
npm test
npm run build
npm run smoke
```

For a custom local run, save the input as `storage/key_value_stores/default/INPUT.json` and run `npm start` after building.

At publication, select **Pay per event** in Apify Console and configure the two custom events from `.actor/pay_per_event.json`. Disable the synthetic `apify-actor-start` and `apify-default-dataset-item` events so each start and saved item is charged once. [Apify pay-per-event setup](https://docs.apify.com/actors/monetize/pay-per-event)
