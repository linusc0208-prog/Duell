FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# DATABASE_URL beim Start setzen (z. B. Supabase). Ohne sie: eingebautes Postgres unter /data
ENV PORT=3000 DB_DIR=/data/pg
VOLUME /data
EXPOSE 3000
CMD ["node", "server/index.js"]
