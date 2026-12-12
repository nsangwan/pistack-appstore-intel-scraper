# AGENTS.md — PiStack Apple App Store Metadata & Reviews Intelligence Scraper

- Runtime: Node 22 (`PATH="/usr/local/bin:$PATH"`), TypeScript strict ESM.
- Pure HTTP (`fetch`) against Apple's official public iTunes Search/Lookup/RSS JSON APIs only. Zero browser, zero CAPTCHA bypass.
- Modular `src/`: `types.ts`, `http.ts`, `itunes.ts`, `filters.ts`, `main.ts`.
- Run `npm test`, `npm run build`, and `npm run smoke` cleanly before finishing.
