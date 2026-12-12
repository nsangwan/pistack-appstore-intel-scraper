import { normalizeInput, reviewFilter } from './filters.js';
import { parseAppIdentifier } from './itunes.js';
import type { ItunesClient } from './itunes.js';
import type { AppRecord, ScrapedRecord, ScrapeError, ScraperInput, Summary } from './types.js';

export const START_EVENT = 'actor-start';
export const ITEM_EVENT = 'item-extracted';

interface ChargeResult {
    chargedCount: number;
    eventChargeLimitReached: boolean;
}

export interface ActorStorage {
    isPayPerEvent: boolean;
    remaining(event: string): number;
    charge(event: string): Promise<ChargeResult>;
    pushData(batch: ScrapedRecord[], event: string): Promise<ChargeResult>;
    writeSummary(summary: Summary): Promise<void>;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function* extract(
    input: ScraperInput,
    apple: ItunesClient,
    errors: ScrapeError[],
): AsyncGenerator<ScrapedRecord[]> {
    const seenApps = new Set<string>();
    const reviewedApps = new Set<string>();
    const matches = reviewFilter(input);

    async function* reviewsFor(app: AppRecord) {
        const { country, trackId } = app;
        const appKey = `${country}:${trackId}`;
        if (reviewedApps.has(appKey)) return;
        reviewedApps.add(appKey);

        const seenReviews = new Set<string>();
        let extracted = 0;
        for (let page = 1; page <= 10 && extracted < input.maxReviewsPerApp; page++) {
            try {
                const reviews = await apple.reviews(app, page, input.reviewSort);
                if (!reviews.length) return;
                const batch = reviews.filter(review => {
                    if (seenReviews.has(review.reviewId)) return false;
                    seenReviews.add(review.reviewId);
                    return matches(review);
                }).slice(0, input.maxReviewsPerApp - extracted);

                if (batch.length) {
                    extracted += batch.length;
                    yield batch;
                }
            } catch (error) {
                errors.push({ operation: 'reviews', country, target: String(trackId), page, message: message(error) });
                return;
            }
        }
    }

    for (const country of input.countries) {
        if (input.mode === 'search') {
            for (const term of input.searchTerms) {
                let apps: AppRecord[];
                try {
                    apps = await apple.search(term, country, input.searchLimit);
                } catch (error) {
                    errors.push({ operation: 'search', country, target: term, message: message(error) });
                    continue;
                }
                const uniqueApps = apps.filter(app => {
                    if (seenApps.has(app.id)) return false;
                    seenApps.add(app.id);
                    return true;
                });
                if (uniqueApps.length) yield uniqueApps;
                if (input.includeReviews) {
                    for (const app of uniqueApps) yield* reviewsFor(app);
                }
            }
            continue;
        }

        for (const target of input.appIdsOrUrls) {
            let app: AppRecord | undefined;
            try {
                const identifier = parseAppIdentifier(target);
                const canonicalId = JSON.stringify([country, identifier.type, identifier.value]);
                if (seenApps.has(canonicalId)) continue;
                seenApps.add(canonicalId);
                app = await apple.lookup(identifier, country);
                if (!app) throw new Error('App not found in this storefront');
            } catch (error) {
                errors.push({ operation: 'lookup', country, target, message: message(error) });
                continue;
            }

            if (input.mode === 'reviews') {
                yield* reviewsFor(app);
            } else if (!seenApps.has(app.id)) {
                seenApps.add(app.id);
                yield [app];
            }
        }
    }
}

export async function runScraper(rawInput: unknown, storage: ActorStorage, apple: ItunesClient): Promise<Summary> {
    const summary: Summary = {
        appsExtracted: 0,
        reviewsExtracted: 0,
        averageRating: null,
        lowRatingShare: null,
        ratingDistribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
        reviewsByVersion: [],
        chargeLimitReached: false,
        errors: [],
    };
    const versions = new Map<string | null, { count: number; ratingTotal: number; low: number }>();
    let ratingTotal = 0;
    let low = 0;

    function countRecords(records: ScrapedRecord[]) {
        for (const record of records) {
            if (record.recordType === 'app') {
                summary.appsExtracted++;
                continue;
            }
            const isLow = Number(record.rating <= 2);
            summary.reviewsExtracted++;
            ratingTotal += record.rating;
            low += isLow;
            const key = String(record.rating);
            summary.ratingDistribution[key] = (summary.ratingDistribution[key] ?? 0) + 1;
            const group = versions.get(record.version) ?? { count: 0, ratingTotal: 0, low: 0 };
            group.count++;
            group.ratingTotal += record.rating;
            group.low += isLow;
            versions.set(record.version, group);
        }
    }

    let operation: 'actor' | 'input' = 'actor';
    try {
        if (storage.remaining(START_EVENT) < 1) {
            summary.chargeLimitReached = true;
            return summary;
        }
        const start = await storage.charge(START_EVENT);
        if (start.eventChargeLimitReached) {
            summary.chargeLimitReached = true;
            return summary;
        }

        operation = 'input';
        const input = normalizeInput(rawInput);
        operation = 'actor';
        if (storage.remaining(ITEM_EVENT) < 1) {
            summary.chargeLimitReached = true;
            return summary;
        }

        for await (const batch of extract(input, apple, summary.errors)) {
            const allowed = storage.remaining(ITEM_EVENT);
            if (allowed < 1) {
                summary.chargeLimitReached = true;
                break;
            }
            const acceptedBatch = batch.slice(0, allowed);
            const result = await storage.pushData(acceptedBatch, ITEM_EVENT);
            countRecords(storage.isPayPerEvent ? acceptedBatch.slice(0, result.chargedCount) : acceptedBatch);
            if (result.eventChargeLimitReached || allowed < batch.length || storage.remaining(ITEM_EVENT) < 1) {
                summary.chargeLimitReached = true;
                break;
            }
        }
        return summary;
    } catch (error) {
        summary.errors.push({ operation, message: message(error) });
        throw error;
    } finally {
        if (summary.reviewsExtracted > 0) {
            summary.averageRating = ratingTotal / summary.reviewsExtracted;
            summary.lowRatingShare = low / summary.reviewsExtracted;
        }
        summary.reviewsByVersion = Array.from(versions, ([version, group]) => ({
            version,
            reviewCount: group.count,
            averageRating: group.ratingTotal / group.count,
            lowRatingShare: group.low / group.count,
        }));
        await storage.writeSummary(summary);
    }
}
