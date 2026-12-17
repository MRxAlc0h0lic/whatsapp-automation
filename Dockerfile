# Production image: Node 20 + system Chromium for whatsapp-web.js (Puppeteer).
FROM node:20-slim

# Chromium and the fonts/libraries it needs (Arabic + emoji fonts included).
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji \
      ca-certificates dumb-init \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Run as an unprivileged user (Chromium itself is started with --no-sandbox, see src/whatsappClient.js).
RUN useradd -m app && chown -R app:app /app
USER app

EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# dumb-init reaps zombie Chromium processes.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/server.js"]
