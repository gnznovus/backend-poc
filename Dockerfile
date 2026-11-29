# syntax=docker/dockerfile:1
FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY renderer/package.json renderer/package-lock.json ./renderer/
RUN npm ci --no-audit --no-fund && npm ci --prefix renderer --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build --chown=pwuser:pwuser /app /app
RUN mkdir -p /app/.poc-private && chown pwuser:pwuser /app/.poc-private
ENV HOST=0.0.0.0 PORT=3105 NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    XDG_CACHE_HOME=/tmp/.cache XDG_CONFIG_HOME=/tmp/.config
USER pwuser
EXPOSE 3105
CMD ["node", "app.js"]
