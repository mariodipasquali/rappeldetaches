FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY server.js db.js ./
COPY public ./public

ENV PORT=3000 \
    DATA_DIR=/app/data

VOLUME /app/data

EXPOSE 3000

CMD ["node", "server.js"]
