# The bot's server (bot/server.ts) on Railway. No packages to install: Node runs the TypeScript as it is and has
# SQLite built in. The database and images live on the volume mounted at /data (DATA_DIR).
FROM node:22-slim
WORKDIR /app
COPY shared shared
COPY site site
COPY bot/package.json bot/server.ts bot/
COPY bot/src bot/src
COPY bot/migrations bot/migrations
ENV NODE_ENV=production DATA_DIR=/data
CMD ["node", "--disable-warning=ExperimentalWarning", "bot/server.ts"]
