import { Actor, log } from 'apify';
import { createItunesClient } from './itunes.js';
import { runScraper } from './scraper.js';

await Actor.main(async () => {
    const input = await Actor.getInput();
    const manager = Actor.getChargingManager();
    const { isPayPerEvent } = manager.getPricingInfo();
    const summary = await runScraper(input, {
        isPayPerEvent,
        remaining: event => isPayPerEvent ? manager.calculateMaxEventChargeCountWithinLimit(event) : Infinity,
        charge: eventName => Actor.charge({ eventName, count: 1 }),
        pushData: (batch, event) => Actor.pushData(batch, event),
        writeSummary: async value => Actor.setValue('SUMMARY', value),
    }, createItunesClient());

    for (const error of summary.errors) {
        log.warning(error.message, { ...error });
    }
    log.info('App Store extraction finished', {
        appsExtracted: summary.appsExtracted,
        reviewsExtracted: summary.reviewsExtracted,
        chargeLimitReached: summary.chargeLimitReached,
        errors: summary.errors.length,
    });
});
