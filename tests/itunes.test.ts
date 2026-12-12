import { describe, expect, it, vi } from 'vitest';
import { createAppleFetch } from '../src/http.js';
import { createItunesClient, parseAppIdentifier } from '../src/itunes.js';

const timestamp = '2026-01-01T00:00:00.000Z';
const rawApp = {
    trackId: 544007664, trackName: 'YouTube', bundleId: 'com.google.ios.youtube',
    wrapperType: 'software', artistName: 'Google', artistId: 281956209, price: 0,
    fileSizeBytes: '123456', artworkUrl100: 'icon', genres: ['Photo & Video'],
    screenshotUrls: ['one'], ipadScreenshotUrls: ['one', 'two'], version: '2.0',
};

describe('App Store identifiers', () => {
    it.each([
        '544007664', ' 00544007664 ', 'https://apps.apple.com/gb/app/youtube/id544007664?l=en',
        'apps.apple.com/app/id544007664', 'https://apps.apple.com/us/app/id544007664/',
    ])('parses %s', value => {
        expect(parseAppIdentifier(value)).toEqual({ type: 'id', value: '544007664' });
    });

    it('keeps bundle IDs intact', () => {
        expect(parseAppIdentifier('com.google.ios.youtube')).toEqual({
            type: 'bundleId', value: 'com.google.ios.youtube',
        });
    });

    it.each(['0', '9007199254740992', 'https://example.com/us/app/id1', 'apps.apple.com/us/artist/id1',
        'https://apps.apple.com.evil.test/us/app/id1', 'id1', ''])('rejects %s', value => {
        expect(() => parseAppIdentifier(value)).toThrow();
    });
});

describe('iTunes JSON handling', () => {
    it('uses storefront queries, retains search positions and normalizes optional fields', async () => {
        const fetchJson = vi.fn().mockResolvedValue({ results: [{ wrapperType: 'track' }, rawApp] });
        const apple = createItunesClient(fetchJson, () => timestamp);
        const apps = await apple.search('photo & video', 'gb', 2);
        expect(fetchJson).toHaveBeenCalledWith('/search', {
            term: 'photo & video', country: 'gb', entity: 'software', limit: '2',
        });
        expect(apps).toEqual([expect.objectContaining({
            id: 'app:gb:544007664:search:photo%20%26%20video',
            searchTerm: 'photo & video', searchRank: 2, country: 'gb', trackId: 544007664,
            sellerName: 'Google', price: 0, fileSizeBytes: 123456, iconUrl: 'icon',
            screenshotUrls: ['one', 'two'], releaseNotes: null, scrapedAt: timestamp,
        })]);
    });

    it('matches lookup results to the exact identifier and handles absent apps', async () => {
        const fetchJson = vi.fn().mockResolvedValue({ results: [{ ...rawApp, trackId: 1, bundleId: 'com.other.app' }, rawApp] });
        const apple = createItunesClient(fetchJson);
        expect(await apple.lookup(parseAppIdentifier('com.google.ios.youtube'), 'us')).toMatchObject({ trackId: 544007664 });
        expect(fetchJson).toHaveBeenCalledWith('/lookup', { bundleId: 'com.google.ios.youtube', country: 'us' });
        expect(await apple.lookup(parseAppIdentifier('123'), 'ca')).toBeUndefined();
        expect(fetchJson).toHaveBeenLastCalledWith('/lookup', { id: '123', country: 'ca' });
        fetchJson.mockResolvedValueOnce({});
        await expect(apple.lookup(parseAppIdentifier('123'), 'ca')).rejects.toThrow('results array');
    });

    it('handles RSS headers, singleton entries, empty feeds, and invalid ratings', async () => {
        const entry = {
            id: { label: '200' }, 'im:rating': { label: '2' }, 'im:version': { label: '1.1' },
            author: { name: { label: 'reviewer' } }, title: { label: 'Title' }, content: { label: 'Body' },
            'im:voteCount': { label: '3' }, 'im:voteSum': { label: '1' },
            updated: { label: '2025-12-12T00:00:00Z' },
        };
        const fetchJson = vi.fn().mockResolvedValueOnce({ results: [rawApp] })
            .mockResolvedValueOnce({ feed: { entry: [rawApp, entry, { ...entry, 'im:rating': { label: '7' } }] } })
            .mockResolvedValueOnce({ feed: { entry } })
            .mockResolvedValueOnce({ feed: {} })
            .mockResolvedValueOnce({ unexpected: true });
        const apple = createItunesClient(fetchJson, () => timestamp);
        const app = (await apple.lookup(parseAppIdentifier('544007664'), 'gb'))!;
        const reviews = await apple.reviews(app, 2, 'mostHelpful');
        expect(fetchJson).toHaveBeenLastCalledWith('/gb/rss/customerreviews/page=2/id=544007664/sortby=mostHelpful/json');
        expect(reviews).toEqual([{
            id: 'review:gb:544007664:200', recordType: 'review', country: 'gb',
            appId: 544007664, appName: 'YouTube', reviewId: '200', author: 'reviewer',
            title: 'Title', content: 'Body', rating: 2, version: '1.1', voteCount: 3, voteSum: 1,
            updatedAt: '2025-12-12T00:00:00Z', scrapedAt: timestamp,
        }]);
        expect(await apple.reviews(app, 3, 'mostHelpful')).toEqual(reviews);
        expect(await apple.reviews(app, 4, 'mostHelpful')).toEqual([]);
        await expect(apple.reviews(app, 5, 'mostHelpful')).rejects.toThrow('feed object');
    });
});

describe('Apple HTTP transport', () => {
    it('encodes parameters, retries transient failures and respects Retry-After', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '2' } }))
            .mockRejectedValueOnce(new TypeError('network error'))
            .mockResolvedValueOnce(Response.json({ results: [] }));
        const wait = vi.fn().mockResolvedValue(undefined);
        await expect(createAppleFetch(fetcher, wait)('/search', { term: 'a&b / 猫' })).resolves.toEqual({ results: [] });
        const [url, options] = fetcher.mock.calls[0]!;
        expect(url.toString()).toBe('https://itunes.apple.com/search?term=a%26b+%2F+%E7%8C%AB');
        expect(options).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) });
        expect(wait.mock.calls).toEqual([[2000], [1000]]);
    });

    it('limits retry attempts and never requests a non-Apple host', async () => {
        const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 503 }));
        const getJson = createAppleFetch(fetcher, vi.fn().mockResolvedValue(undefined));
        await expect(getJson('/lookup')).rejects.toThrow('HTTP 503');
        await expect(getJson('//example.com/lookup')).rejects.toThrow('iTunes API URL');
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it('returns client errors immediately', async () => {
        const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
        const wait = vi.fn();
        await expect(createAppleFetch(fetcher, wait)('/lookup')).rejects.toThrow('HTTP 404');
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(wait).not.toHaveBeenCalled();
    });
});
