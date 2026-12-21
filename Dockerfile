# The API server image (used by docker-compose.yml; Render builds from source instead).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

# Install dependencies first so code changes don't invalidate this layer. All workspace
# manifests are needed for `npm ci` to accept the lockfile.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev && npm cache clean --force

COPY server/src server/src
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.js"]
