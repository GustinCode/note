# Stage 1: Build React + Vite frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# Stage 2: Production runtime (Express API + compiled SPA, isolated from /app/content)
FROM node:22-alpine AS runtime
WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

COPY backend/src ./src
COPY --from=frontend-builder /build/frontend/dist /app/public

# /app/content is mounted from host ./backend/content and kept strictly outside /app/public
RUN mkdir -p /app/content/notes /app/content/attachments \
  && chmod -R a+rX /app/backend /app/public \
  && chmod 777 /app/content /app/content/notes /app/content/attachments

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    MONGODB_USE_MEMORY=false \
    MONGODB_URI=mongodb://127.0.0.1:27017/note_mvp \
    MONGODB_DB_NAME=note_mvp \
    CONTENT_ROOT=/app/content \
    FRONTEND_DIST_DIR=/app/public \
    CORS_ORIGIN=*

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "/app/backend/src/server.js"]
