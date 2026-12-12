import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AppRecord, ReviewRecord, ScrapedRecord, Summary } from '../src/types.js';

const run = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'pistack-appstore-smoke-'));
const trackId = 544007664;
const bundleId = 'com.google.ios.youtube';

async function runActor(input: { mode: string } & Record<string, unknown>) {
    const storageDir = join(root, input.mode);
    const kv = join(storageDir, 'key_value_stores', 'default');
    await mkdir(kv, { recursive: true });
    await writeFile(join(kv, 'INPUT.json'), JSON.stringify(input));
    try {
        await run(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
            timeout: 90_000,
            env: {
                PATH: process.env.PATH,
                CRAWLEE_STORAGE_DIR: storageDir,
            },
        });
    } catch (error) {
        if (error instanceof Error && 'stdout' in error) console.error(error.stdout);
        throw error;
    }
    const summary: Summary = JSON.parse(await readFile(join(kv, 'SUMMARY.json'), 'utf8'));
    assert.deepEqual(summary.errors, []);
    assert.equal(summary.chargeLimitReached, false);

    const dataset = join(storageDir, 'datasets', 'default');
    const files = (await readdir(dataset)).filter(file => /^\d+\.json$/.test(file)).sort();
    const items = await Promise.all(files.map(async file =>
        JSON.parse(await readFile(join(dataset, file), 'utf8')) as ScrapedRecord));
    return { items, summary };
}

try {
    const metadata = await runActor({ mode: 'apps', appIdsOrUrls: [bundleId], countries: ['us'] });
    assert.equal(metadata.summary.appsExtracted, 1);
    assert.equal(metadata.items.length, 1);
    const app = metadata.items[0] as AppRecord;
    assert.equal(app.recordType, 'app');
    assert.equal(app.trackId, trackId);
    assert.equal(app.bundleId, bundleId);
    assert.ok(app.name && app.version && app.trackViewUrl);

    const customer = await runActor({
        mode: 'reviews', appIdsOrUrls: [String(trackId)], countries: ['us'], maxReviewsPerApp: 5,
    });
    assert.equal(customer.summary.reviewsExtracted, 5);
    assert.equal(customer.items.length, 5);
    assert.equal(new Set(customer.items.map(item => item.id)).size, 5);
    for (const record of customer.items) {
        assert.equal(record.recordType, 'review');
        const review = record as ReviewRecord;
        assert.equal(review.country, 'us');
        assert.equal(review.appId, trackId);
        assert.equal(review.appName, app.name);
        assert.ok(review.reviewId && review.content && review.rating >= 1 && review.rating <= 5);
    }
    assert.ok(customer.summary.averageRating !== null && customer.summary.averageRating >= 1);

    const ranking = await runActor({ mode: 'search', searchTerms: ['youtube'], countries: ['us'], searchLimit: 5 });
    assert.equal(ranking.summary.appsExtracted, ranking.items.length);
    const rankedApp = ranking.items.find(item => item.recordType === 'app' && item.trackId === trackId) as AppRecord | undefined;
    assert.ok(rankedApp?.searchRank && rankedApp.searchRank <= 5);
    assert.equal(rankedApp.searchTerm, 'youtube');

    console.log(`Apple live smoke passed: ${app.name} (${trackId}), ${customer.items.length} customer reviews, rank ${rankedApp.searchRank} for "youtube" in the US storefront.`);
} finally {
    await rm(root, { recursive: true, force: true });
}
