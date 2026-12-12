export type Mode = 'search' | 'apps' | 'reviews';
export type ReviewSort = 'mostRecent' | 'mostHelpful';

export interface ScraperInput {
    mode: Mode;
    searchTerms: string[];
    appIdsOrUrls: string[];
    countries: string[];
    searchLimit: number;
    includeReviews: boolean;
    maxReviewsPerApp: number;
    reviewSort: ReviewSort;
    minRating: number;
    maxRating: number;
    onlyLowRatings: boolean;
    keywordFilter: string;
}

interface BaseRecord {
    id: string;
    country: string;
    scrapedAt: string;
}

export interface AppRecord extends BaseRecord {
    recordType: 'app';
    trackId: number;
    bundleId: string | null;
    name: string;
    sellerName: string | null;
    artistId: number | null;
    primaryGenre: string | null;
    genres: string[];
    price: number | null;
    formattedPrice: string | null;
    currency: string | null;
    averageUserRating: number | null;
    userRatingCount: number | null;
    version: string | null;
    releaseDate: string | null;
    currentVersionReleaseDate: string | null;
    releaseNotes: string | null;
    minimumOsVersion: string | null;
    fileSizeBytes: number | null;
    contentAdvisoryRating: string | null;
    trackViewUrl: string | null;
    iconUrl: string | null;
    screenshotUrls: string[];
    description: string | null;
    searchTerm?: string;
    searchRank?: number;
}

export interface ReviewRecord extends BaseRecord {
    recordType: 'review';
    appId: number;
    appName: string;
    reviewId: string;
    author: string | null;
    title: string;
    content: string;
    rating: number;
    version: string | null;
    voteSum: number | null;
    voteCount: number | null;
    updatedAt: string | null;
}

export type ScrapedRecord = AppRecord | ReviewRecord;

export interface ScrapeError {
    operation: 'input' | 'search' | 'lookup' | 'reviews' | 'actor';
    message: string;
    country?: string;
    target?: string;
    page?: number;
}

export interface Summary {
    appsExtracted: number;
    reviewsExtracted: number;
    averageRating: number | null;
    lowRatingShare: number | null;
    ratingDistribution: Record<string, number>;
    reviewsByVersion: {
        version: string | null;
        reviewCount: number;
        averageRating: number;
        lowRatingShare: number;
    }[];
    chargeLimitReached: boolean;
    errors: ScrapeError[];
}
