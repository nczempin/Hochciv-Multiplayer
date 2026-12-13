# Discord Activity bridge: bundle activity/bridge.js with the Embedded App SDK (dev dependencies)
FROM node:24-slim AS activity
WORKDIR /build
COPY package*.json ./
RUN npm ci
COPY activity ./activity
# the inline handlers of mp.js and client/ – their shapes are the bridge's allow-list (R-04)
COPY mp.js ./
COPY client ./client
RUN node activity/build.js

FROM node:24-slim

WORKDIR /app

# Copy dependency files first
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=activity /build/node_modules/.cache/hochciv-activity ./node_modules/.cache/hochciv-activity

# Copy application files – including the game itself (HochCiv/, and HochCiv-v114/, HochCiv-v113/, HochCiv-v112/, HochCiv-v108/ and HochCiv-v107/
# for Rundenspiele started on those versions). Nothing is downloaded, neither at build time nor at start.
COPY . .

# The game is served straight from its folders (utils/game-page.js) – nothing is built into the
# image. The server runs as `node` and may write nothing in /app – its own code and the game stay
# root's, so a bug in it can't be turned into a changed server.
RUN chmod +x entrypoint.sh

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["/app/entrypoint.sh"]
