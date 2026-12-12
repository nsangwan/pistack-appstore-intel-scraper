import type { ReviewRecord, ScraperInput } from './types.js';

export function objectValue(value: unknown): Record<string, unknown> | undefined {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : undefined;
}

export function normalizeInput(raw: unknown): ScraperInput {
    const input = objectValue(raw);
    if (!input) throw new Error('Input must be a JSON object');

    function strings(key: string, fallback: string[] = []) {
        const values = input?.[key] ?? fallback;
        if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || !value.trim())) {
            throw new Error(`${key} must be an array of non-empty strings`);
        }
        return [...new Set(values.map((value: string) => value.trim()))];
    }

    function integer(key: string, fallback: number, min: number, max: number) {
        const value = input?.[key] ?? fallback;
        if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
            throw new Error(`${key} must be an integer between ${min} and ${max}`);
        }
        return value;
    }

    function boolean(key: string) {
        const value = input?.[key] ?? false;
        if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
        return value;
    }

    const mode = input.mode ?? 'search';
    if (mode !== 'search' && mode !== 'apps' && mode !== 'reviews') {
        throw new Error('mode must be search, apps, or reviews');
    }
    const searchTerms = strings('searchTerms');
    const appIdsOrUrls = strings('appIdsOrUrls');
    if (mode === 'search' && !searchTerms.length) throw new Error('searchTerms is required in search mode');
    if (mode !== 'search' && !appIdsOrUrls.length) throw new Error(`appIdsOrUrls is required in ${mode} mode`);

    const countries = [...new Set(strings('countries', ['us']).map(country => country.toLowerCase()))];
    if (!countries.length || countries.some(country => !/^[a-z]{2}$/.test(country))) {
        throw new Error('countries must contain two-letter App Store country codes');
    }
    const reviewSort = input.reviewSort ?? 'mostRecent';
    if (reviewSort !== 'mostRecent' && reviewSort !== 'mostHelpful') {
        throw new Error('reviewSort must be mostRecent or mostHelpful');
    }
    const minRating = integer('minRating', 1, 1, 5);
    const maxRating = integer('maxRating', 5, 1, 5);
    if (minRating > maxRating) throw new Error('minRating must be less than or equal to maxRating');
    const keywordFilter = input.keywordFilter ?? '';
    if (typeof keywordFilter !== 'string') throw new Error('keywordFilter must be a string');

    return {
        mode, searchTerms, appIdsOrUrls, countries, reviewSort, minRating, maxRating,
        searchLimit: integer('searchLimit', 20, 1, 200),
        includeReviews: boolean('includeReviews'),
        maxReviewsPerApp: integer('maxReviewsPerApp', 50, 1, 500),
        onlyLowRatings: boolean('onlyLowRatings'),
        keywordFilter: keywordFilter.trim(),
    };
}

export function reviewFilter(input: ScraperInput): (review: ReviewRecord) => boolean {
    const keyword = input.keywordFilter.normalize('NFC').toLowerCase();
    const maxRating = input.onlyLowRatings ? Math.min(input.maxRating, 2) : input.maxRating;
    return review => review.rating >= input.minRating && review.rating <= maxRating
        && (!keyword || [review.title, review.content].some(text =>
            text.normalize('NFC').toLowerCase().includes(keyword)));
}
