FROM node:22-bookworm-slim AS backend
WORKDIR /app
COPY package.json ./
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY shared/ /app/shared/
COPY backend/src/ ./src/
ENV NODE_ENV=production
USER node
EXPOSE 4000
CMD ["node", "src/index.js"]

# Only this target installs the optional native inference dependencies.
FROM node:22-bookworm-slim AS local-model-deps
USER node
WORKDIR /home/node
COPY --chown=node:node backend/local-inference/package*.json ./
RUN npm ci --omit=dev

FROM backend AS local-inference
COPY --from=local-model-deps /home/node/node_modules ./local-inference/node_modules
COPY backend/local-inference/pipeline.js ./local-inference/pipeline.js
ENV AI_POLICY_MODEL_PROVIDER=local

# The last stage is the default Docker build.
FROM backend AS production
