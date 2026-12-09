FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production TOKENSELLER_HOST=0.0.0.0 TOKENSELLER_DATA_DIR=/app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY package.json ./
RUN mkdir data && chown node:node data
USER node
EXPOSE 4173
CMD ["node", "server/server.mjs"]
