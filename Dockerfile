# Etapa 1: build
FROM node:22-alpine as builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Etapa 2: producción
FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
RUN npm prune --omit=dev
USER node
# No copiamos .env, las variables se definen en Render
EXPOSE 3000
CMD ["sh", "-c", "npx typeorm migration:run -d dist/data-source.js && node dist/main.js"]
