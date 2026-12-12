FROM apify/actor-node:22 AS build
COPY --chown=myuser:myuser package*.json ./
RUN npm ci --include=dev
COPY --chown=myuser:myuser tsconfig.json ./
COPY --chown=myuser:myuser src ./src
RUN npm run build

FROM apify/actor-node:22
COPY --chown=myuser:myuser package*.json ./
RUN npm ci --omit=dev
COPY --from=build --chown=myuser:myuser /usr/src/app/dist ./dist
USER myuser
CMD ["npm", "start"]
