FROM node:22-bookworm-slim AS dependencies
WORKDIR /app/backend
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production DEPLOY_PROFILE=render-free PORT=3000
WORKDIR /app/backend
COPY --from=dependencies /app/backend/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
