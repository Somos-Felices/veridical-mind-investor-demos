FROM node:26-alpine

ENV NODE_ENV=production PORT=4173 HOST=0.0.0.0
WORKDIR /app

COPY --chown=node:node package.json server.mjs ./
COPY --chown=node:node public ./public

USER node
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:4173/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
