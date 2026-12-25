# Church 2.0 API - production image.
# Build from the project root:
#   docker build -f backend/Dockerfile -t churchconnect-api .
FROM node:22-alpine

WORKDIR /app/backend

# Install production deps first for better layer caching
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

# App source
COPY src ./src

# Ministry engine shared by the API and browser app.
COPY shared/ai-engine.js /app/shared/ai-engine.js

ENV NODE_ENV=production
EXPOSE 4000

# Small init so SIGTERM reaches node for graceful shutdown
RUN apk add --no-cache tini
ENTRYPOINT ["/sbin/tini", "--"]

# Run migrations, then start the API
CMD ["sh", "-c", "node src/db/migrate.js && node src/index.js"]

