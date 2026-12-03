# The whole app in one container: API + Playwright audit worker + the website (served from the same URL).
# Works on Render, Cloud Run, Fly.io or any Docker host.
# The Playwright base image already contains Chromium and its system libraries; its version
# MUST match the "playwright" version in apps/api/package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble AS build
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
# The website is built to be served by the API itself (same origin: no CORS, no API URL to configure).
RUN npm run build -w @website-audit/shared && npm run build -w @website-audit/api \
 && VITE_SAME_ORIGIN=1 npm run build -w @website-audit/web

FROM mcr.microsoft.com/playwright:v1.63.0-noble AS runtime
ENV NODE_ENV=production \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PORT=10000
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
# Only the API's production dependencies (no React/Vite/firebase-tools).
RUN npm ci --omit=dev --workspace @website-audit/api --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
WORKDIR /app/apps/api
EXPOSE 10000
CMD ["node", "--enable-source-maps", "dist/server.js"]
