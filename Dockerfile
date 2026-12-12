FROM apify/actor-node:22 AS build
RUN rm -rf ./node_modules ./main.js
COPY --chown=myuser:myuser package*.json ./
RUN npm ci --include=dev --no-audit
COPY --chown=myuser:myuser tsconfig.json ./
COPY --chown=myuser:myuser src ./src
RUN npm run build && npm prune --omit=dev --no-audit

FROM apify/actor-node:22
RUN rm -rf ./node_modules ./main.js
COPY --chown=myuser:myuser package*.json ./
COPY --from=build --chown=myuser:myuser /usr/src/app/node_modules ./node_modules
COPY --from=build --chown=myuser:myuser /usr/src/app/dist ./dist
USER myuser
CMD ["node", "--max-old-space-size=192", "dist/main.js"]
