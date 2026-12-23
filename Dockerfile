# syntax=docker/dockerfile:1
FROM node:20-alpine

# Set hospital local timezone (Thailand +07:00)
RUN apk add --no-cache tzdata \
  && cp /usr/share/zoneinfo/Asia/Bangkok /etc/localtime \
  && echo "Asia/Bangkok" > /etc/timezone

ENV NODE_ENV=production \
    TZ=Asia/Bangkok \
    PORT=3080 \
    HOST=0.0.0.0

WORKDIR /app

# Install production dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy application source and static assets
COPY src ./src
COPY public ./public
COPY assets ./assets
COPY sql ./sql

# Prepare writable directory for optional mounted .env / runtime files
RUN mkdir -p /app/logs && chown -R node:node /app

USER node

EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
