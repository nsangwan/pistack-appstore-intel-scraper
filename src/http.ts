import { setTimeout as sleep } from 'node:timers/promises';

const APPLE_ORIGIN = 'https://itunes.apple.com';
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 15_000;
const MAX_RETRY_DELAY_MS = 30_000;

export class AppleHttpError extends Error {
    constructor(readonly status: number, readonly retryAfter: string | null) {
        super(`Apple returned HTTP ${status}`);
    }
}

export function createAppleFetch(fetcher: typeof fetch = fetch, wait: (ms: number) => Promise<unknown> = sleep) {
    return async (path: string, query: Record<string, string> = {}): Promise<unknown> => {
        const url = new URL(path, APPLE_ORIGIN);
        if (url.origin !== APPLE_ORIGIN) throw new Error('Expected an Apple iTunes API URL');
        url.search = new URLSearchParams(query).toString();

        for (let attempt = 1; ; attempt++) {
            try {
                const response = await fetcher(url, {
                    redirect: 'error',
                    headers: { accept: 'application/json' },
                    signal: AbortSignal.timeout(TIMEOUT_MS),
                });
                if (!response.ok) {
                    await response.body?.cancel();
                    throw new AppleHttpError(response.status, response.headers.get('retry-after'));
                }
                return await response.json();
            } catch (error) {
                let delay = 500 * 2 ** (attempt - 1);
                if (error instanceof AppleHttpError) {
                    if (![408, 429].includes(error.status) && error.status < 500) throw error;
                    if (error.retryAfter) {
                        const seconds = Number(error.retryAfter);
                        const requestedDelay = Number.isFinite(seconds)
                            ? seconds * 1000
                            : Date.parse(error.retryAfter) - Date.now();
                        if (Number.isFinite(requestedDelay)) delay = Math.max(delay, requestedDelay);
                    }
                }
                if (attempt === MAX_ATTEMPTS || delay > MAX_RETRY_DELAY_MS) throw error;
                await wait(delay);
            }
        }
    };
}
