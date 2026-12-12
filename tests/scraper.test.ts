import { describe, expect, it, vi } from 'vitest';
import { normalizeInput } from '../src/filters.js';
import { createItunesClient } from '../src/itunes.js';
import { ITEM_EVENT, runScraper, START_EVENT } from '../src/scraper.js';
import type { ActorStorage } from '../src/scraper.js';
import type { ScrapedRecord } from '../src/types.js';

const rawApp = { trackId: 123, trackName: 'Example', bundleId: 'com.example.app' };
const lookup = { mode: 'apps', appIdsOrUrls: ['123'] };
const reviewsInput = { ...lookup, mode: 'reviews' };
const search = { mode: 'search', searchTerms: ['example'] };
const feed = (...entry: object[]) => ({ feed: { entry } });
function review(id: string, rating: number, title = 'Useful', version = '1.0', content = 'Body') {
    return { id: { label: id }, 'im:rating': { label: String(rating) }, 'im:version': { label: version },
        title: { label: title }, content: { label: content } };
}

function storage(budget = Infinity) {
    const records: ScrapedRecord[] = [];
    const sink = {
        isPayPerEvent: Number.isFinite(budget),
        remaining: vi.fn(() => budget),
        charge: vi.fn(async () => {
            budget--;
            return { chargedCount: Number(sink.isPayPerEvent), eventChargeLimitReached: budget <= 0 };
        }),
        pushData: vi.fn(async (batch: ScrapedRecord[], _event: string) => {
            records.push(...batch);
            budget -= batch.length;
            return { chargedCount: sink.isPayPerEvent ? batch.length : 0, eventChargeLimitReached: budget <= 0 };
        }),
        writeSummary: vi.fn<ActorStorage['writeSummary']>().mockResolvedValue(undefined),
    };
    return { sink, records };
}

describe('input validation', () => {
    it('defaults controls and normalizes duplicate storefronts and inputs', () => {
        expect(normalizeInput({ searchTerms: ['  notes', 'notes'], countries: ['GB', 'gb', 'US'] }))
            .toMatchObject({ mode: 'search', searchTerms: ['notes'], countries: ['gb', 'us'],
                minRating: 1, maxRating: 5, maxReviewsPerApp: 50, reviewSort: 'mostRecent', includeReviews: false });
    });

    it.each([null, {}, { ...search, mode: 'other' }, { mode: 'reviews' }, { ...search, countries: [] },
        { ...search, countries: ['usa'] }, { ...search, maxReviewsPerApp: 501 }, { ...search, searchLimit: 201 },
        { ...search, minRating: 3, maxRating: 2 }, { ...search, reviewSort: 'recent' },
        { ...search, includeReviews: 'yes' }, { ...search, appIdsOrUrls: [1] }, { ...search, keywordFilter: [] },
    ])('rejects invalid input %#', input => {
        expect(() => normalizeInput(input)).toThrow();
    });
});

describe('scraper workflow', () => {
    it('writes app metadata once per country even with mixed lookup aliases', async () => {
        const { sink, records } = storage();
        const fetchJson = vi.fn().mockResolvedValue({ results: [rawApp] });
        const summary = await runScraper({
            ...lookup, countries: ['us', 'gb'],
            appIdsOrUrls: ['123', 'https://apps.apple.com/ca/app/example/id123', 'com.example.app', 'bad input'],
        }, sink, createItunesClient(fetchJson));
        expect(fetchJson).toHaveBeenCalledTimes(4);
        expect(records.map(item => item.id)).toEqual(['app:us:123', 'app:gb:123']);
        expect(summary).toMatchObject({ appsExtracted: 2, reviewsExtracted: 0, averageRating: null, lowRatingShare: null });
        expect(summary.errors).toMatchObject([
            { operation: 'lookup', country: 'us', target: 'bad input' },
            { operation: 'lookup', country: 'gb', target: 'bad input' },
        ]);
    });

    it('retains per-term rankings and fetches reviews once per app and storefront', async () => {
        const { sink, records } = storage();
        const fetchJson = vi.fn(async (path: string) => path === '/search'
            ? { results: [rawApp, rawApp] } : feed(review('a', 5)));
        const summary = await runScraper({
            ...search, searchTerms: ['one', 'two'], countries: ['us', 'gb'], includeReviews: true, maxReviewsPerApp: 1,
        }, sink, createItunesClient(fetchJson));
        expect(summary).toMatchObject({ appsExtracted: 4, reviewsExtracted: 2, errors: [] });
        expect(fetchJson).toHaveBeenCalledTimes(6);
        expect(records.filter(row => row.recordType === 'app').map(row => [row.country, row.searchTerm, row.searchRank]))
            .toEqual([['us', 'one', 1], ['us', 'two', 1], ['gb', 'one', 1], ['gb', 'two', 1]]);
    });

    it('paginates after filtering, deduplicates rows, and computes analytics from saved reviews', async () => {
        const { sink, records } = storage();
        const fetchJson = vi.fn().mockResolvedValueOnce({ results: [rawApp] })
            .mockResolvedValueOnce(feed(review('skip', 5, 'Café'), review('a', 1, 'Café crashes')))
            .mockResolvedValueOnce(feed(review('a', 1, 'Café crashes'), review('b', 2, 'Bug', '2.0', 'My CAFE\u0301 is broken')))
            .mockResolvedValueOnce(feed(review('c', 1, 'Café'), review('d', 2, 'Café')));
        const summary = await runScraper({
            ...reviewsInput, keywordFilter: ' CAFÉ ', onlyLowRatings: true, maxReviewsPerApp: 3, reviewSort: 'mostHelpful',
        }, sink, createItunesClient(fetchJson));
        expect(records.map(item => item.id)).toEqual(['review:us:123:a', 'review:us:123:b', 'review:us:123:c']);
        expect(fetchJson).toHaveBeenLastCalledWith('/us/rss/customerreviews/page=3/id=123/sortby=mostHelpful/json');
        expect(summary).toMatchObject({
            appsExtracted: 0, reviewsExtracted: 3, averageRating: 4 / 3, lowRatingShare: 1,
            ratingDistribution: { '1': 2, '2': 1, '3': 0, '4': 0, '5': 0 },
            reviewsByVersion: [
                { version: '1.0', reviewCount: 2, averageRating: 1, lowRatingShare: 1 },
                { version: '2.0', reviewCount: 1, averageRating: 2, lowRatingShare: 1 },
            ],
        });
        expect(sink.writeSummary).toHaveBeenCalledWith(summary);
    });

    it('honors explicit bounds and visits at most ten RSS pages', async () => {
        const { sink } = storage();
        const fetchJson = vi.fn().mockResolvedValueOnce({ results: [rawApp] })
            .mockResolvedValue(feed(review('outside', 1)));
        const summary = await runScraper({
            ...reviewsInput, minRating: 2, maxRating: 4, maxReviewsPerApp: 500,
        }, sink, createItunesClient(fetchJson));
        expect(summary.reviewsExtracted).toBe(0);
        expect(fetchJson).toHaveBeenCalledTimes(11);
        expect(fetchJson).toHaveBeenLastCalledWith('/us/rss/customerreviews/page=10/id=123/sortby=mostRecent/json');
        expect(sink.pushData).not.toHaveBeenCalled();
    });

    it('keeps earlier results and continues to the next app after a feed failure', async () => {
        const { sink } = storage();
        const fetchJson = vi.fn().mockResolvedValueOnce({ results: [rawApp] })
            .mockResolvedValueOnce(feed(review('a', 1))).mockRejectedValueOnce(new Error('RSS down'))
            .mockResolvedValueOnce({ results: [{ ...rawApp, trackId: 124 }] })
            .mockResolvedValueOnce(feed(review('a', 5))).mockResolvedValueOnce(feed());
        const summary = await runScraper({
            ...reviewsInput, appIdsOrUrls: ['123', '124'],
        }, sink, createItunesClient(fetchJson));
        expect(summary).toMatchObject({ reviewsExtracted: 2, averageRating: 3, lowRatingShare: 0.5,
            errors: [{ operation: 'reviews', country: 'us', target: '123', page: 2, message: 'RSS down' }] });
    });
});

describe('PPE enforcement', () => {
    it('skips all requests when there is no budget for actor-start', async () => {
        const { sink } = storage(0);
        const fetchJson = vi.fn();
        const summary = await runScraper(search, sink, createItunesClient(fetchJson));
        expect(sink.charge).not.toHaveBeenCalled();
        expect(fetchJson).not.toHaveBeenCalled();
        expect(summary.chargeLimitReached).toBe(true);
        expect(sink.writeSummary).toHaveBeenCalledOnce();
    });

    it('charges one start and stops before Apple requests when it consumes the budget', async () => {
        const { sink } = storage(1);
        const fetchJson = vi.fn();
        const summary = await runScraper(search, sink, createItunesClient(fetchJson));
        expect(sink.charge.mock.calls).toEqual([[START_EVENT]]);
        expect(fetchJson).not.toHaveBeenCalled();
        expect(summary).toMatchObject({ chargeLimitReached: true, appsExtracted: 0 });
    });

    it('clips batches to the remaining budget and never requests the next term or reviews', async () => {
        const { sink, records } = storage(2);
        const fetchJson = vi.fn().mockResolvedValue({ results: [rawApp, { ...rawApp, trackId: 124 }] });
        const summary = await runScraper({
            ...search, searchTerms: ['one', 'two'], includeReviews: true,
        }, sink, createItunesClient(fetchJson));
        expect(sink.charge.mock.calls).toEqual([[START_EVENT]]);
        expect(sink.pushData).toHaveBeenCalledExactlyOnceWith(records, ITEM_EVENT);
        expect(records).toHaveLength(1);
        expect(fetchJson).toHaveBeenCalledOnce();
        expect(summary).toMatchObject({ appsExtracted: 1, reviewsExtracted: 0, chargeLimitReached: true });
    });

    it('honors a partial charge-limit result and counts just its accepted prefix', async () => {
        const { sink } = storage(100);
        sink.pushData.mockResolvedValue({ chargedCount: 1, eventChargeLimitReached: true });
        const fetchJson = vi.fn().mockResolvedValueOnce({ results: [rawApp] })
            .mockResolvedValueOnce(feed(review('a', 5), review('b', 1)));
        const summary = await runScraper(reviewsInput, sink, createItunesClient(fetchJson));
        expect(summary).toMatchObject({ reviewsExtracted: 1, averageRating: 5, lowRatingShare: 0, chargeLimitReached: true });
        expect(fetchJson).toHaveBeenCalledTimes(2);
    });

    it('writes SUMMARY after validation and dataset failures', async () => {
        const { sink } = storage();
        const apple = createItunesClient(vi.fn().mockResolvedValue({ results: [rawApp] }));
        await expect(runScraper({}, sink, apple)).rejects.toThrow('searchTerms');
        expect(sink.writeSummary).toHaveBeenLastCalledWith(expect.objectContaining({
            errors: [expect.objectContaining({ operation: 'input' })],
        }));
        sink.pushData.mockRejectedValue(new Error('storage unavailable'));
        await expect(runScraper(lookup, sink, apple)).rejects.toThrow('storage unavailable');
        expect(sink.writeSummary).toHaveBeenLastCalledWith(expect.objectContaining({
            appsExtracted: 0, errors: [{ operation: 'actor', message: 'storage unavailable' }],
        }));
    });
});
