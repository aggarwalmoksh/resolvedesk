FROM node:22-bookworm-slim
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
