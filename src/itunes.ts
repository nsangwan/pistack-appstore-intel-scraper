import { objectValue } from './filters.js';
import { createAppleFetch } from './http.js';
import type { AppRecord, ReviewRecord, ReviewSort } from './types.js';

export type AppIdentifier = { type: 'id' | 'bundleId'; value: string };

export function parseAppIdentifier(input: string): AppIdentifier {
    const value = input.trim();
    function trackId(digits: string): AppIdentifier {
        const id = Number(digits);
        if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid Apple track ID');
        return { type: 'id', value: String(id) };
    }

    if (/^\d+$/.test(value)) return trackId(value);
    if (/^(?:https?:\/\/)?apps\.apple\.com\//i.test(value)) {
        const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
        const match = url.pathname.match(/^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)*id(\d+)\/?$/i);
        if (match?.[1]) return trackId(match[1]);
        throw new Error('App Store URL must contain an app track ID');
    }

    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value)) return { type: 'bundleId', value };
    throw new Error('Expected a numeric track ID, apps.apple.com app URL, or bundle ID');
}

function string(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function number(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function integer(value: unknown): number | null {
    const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function label(value: unknown): string | null {
    return string(objectValue(value)?.label);
}

function normalizeApp(raw: unknown, country: string, scrapedAt: string): AppRecord | undefined {
    const app = objectValue(raw);
    const trackId = integer(app?.trackId);
    const name = string(app?.trackName);
    if (!app || !trackId || !name || (app.wrapperType !== undefined && app.wrapperType !== 'software')) {
        return undefined;
    }

    return {
        id: `app:${country}:${trackId}`,
        recordType: 'app', country, trackId, name, scrapedAt,
        bundleId: string(app.bundleId),
        sellerName: string(app.sellerName) ?? string(app.artistName),
        artistId: integer(app.artistId),
        primaryGenre: string(app.primaryGenreName),
        genres: strings(app.genres),
        price: number(app.price),
        formattedPrice: string(app.formattedPrice),
        currency: string(app.currency),
        averageUserRating: number(app.averageUserRating),
        userRatingCount: integer(app.userRatingCount),
        version: string(app.version),
        releaseDate: string(app.releaseDate),
        currentVersionReleaseDate: string(app.currentVersionReleaseDate),
        releaseNotes: string(app.releaseNotes),
        minimumOsVersion: string(app.minimumOsVersion),
        fileSizeBytes: integer(app.fileSizeBytes),
        contentAdvisoryRating: string(app.contentAdvisoryRating) ?? string(app.trackContentRating),
        trackViewUrl: string(app.trackViewUrl),
        iconUrl: string(app.artworkUrl512) ?? string(app.artworkUrl100) ?? string(app.artworkUrl60),
        screenshotUrls: [...new Set([
            ...strings(app.screenshotUrls), ...strings(app.ipadScreenshotUrls), ...strings(app.appletvScreenshotUrls),
        ])],
        description: string(app.description),
    };
}

function normalizeReview(raw: unknown, app: AppRecord, scrapedAt: string): ReviewRecord | undefined {
    const entry = objectValue(raw);
    const reviewId = label(entry?.id);
    const rating = integer(label(entry?.['im:rating']));
    if (!entry || !reviewId || rating === null || rating < 1 || rating > 5) return undefined;

    return {
        id: `review:${app.country}:${app.trackId}:${reviewId}`,
        recordType: 'review',
        country: app.country,
        appId: app.trackId,
        appName: app.name,
        reviewId,
        author: label(objectValue(entry.author)?.name),
        title: label(entry.title) ?? '',
        content: label(entry.content) ?? '',
        rating,
        version: label(entry['im:version']),
        voteSum: integer(label(entry['im:voteSum'])),
        voteCount: integer(label(entry['im:voteCount'])),
        updatedAt: label(entry.updated),
        scrapedAt,
    };
}

export function createItunesClient(getJson = createAppleFetch(), now = () => new Date().toISOString()) {
    function results(payload: unknown, country: string) {
        const items = objectValue(payload)?.results;
        if (!Array.isArray(items)) throw new Error('Apple iTunes response is missing its results array');
        const scrapedAt = now();
        return items.map(item => normalizeApp(item, country, scrapedAt));
    }

    return {
        async search(term: string, country: string, limit: number): Promise<AppRecord[]> {
            const data = await getJson('/search', { term, country, entity: 'software', limit: String(limit) });
            return results(data, country).slice(0, limit).flatMap((app, index) => {
                if (!app) return [];
                return [{
                    ...app,
                    id: `${app.id}:search:${encodeURIComponent(term)}`,
                    searchTerm: term,
                    searchRank: index + 1,
                }];
            });
        },

        async lookup(identifier: AppIdentifier, country: string): Promise<AppRecord | undefined> {
            const data = await getJson('/lookup', { [identifier.type]: identifier.value, country });
            return results(data, country).find(app => identifier.type === 'id'
                ? String(app?.trackId) === identifier.value
                : app?.bundleId?.toLowerCase() === identifier.value.toLowerCase());
        },

        async reviews(app: AppRecord, page: number, sort: ReviewSort): Promise<ReviewRecord[]> {
            const data = await getJson(`/${app.country}/rss/customerreviews/page=${page}/id=${app.trackId}/sortby=${sort}/json`);
            const feed = objectValue(objectValue(data)?.feed);
            if (!feed) throw new Error('Apple RSS response is missing its feed object');
            const entries = feed.entry ?? [];
            const scrapedAt = now();
            return (Array.isArray(entries) ? entries : [entries])
                .map(item => normalizeReview(item, app, scrapedAt))
                .filter((review): review is ReviewRecord => review !== undefined);
        },
    };
}

export type ItunesClient = ReturnType<typeof createItunesClient>;
