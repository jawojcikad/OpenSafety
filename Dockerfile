# syntax=docker/dockerfile:1

FROM oven/bun:1-alpine AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN bun install --frozen-lockfile

COPY server ./server
COPY web ./web
COPY llms.txt ./llms.txt
RUN bun run build

FROM oven/bun:1-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATABASE_PATH=/data/fieldward.db \
    UPLOAD_DIR=/data/uploads

COPY --from=builder /app/package.json /app/bun.lock /app/llms.txt ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/server ./server
COPY --from=builder /app/web/dist ./web/dist

RUN mkdir -p /data/uploads && chown -R bun:bun /data /app
USER bun

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/health'); if (!r.ok) process.exit(1)"

CMD ["sh", "-c", "bun run db:migrate && bun run start"]
