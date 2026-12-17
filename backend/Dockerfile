# Étape de build
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY . .

# Étape finale
FROM node:20-alpine
WORKDIR /app
COPY --from=build /app /app
EXPOSE 4000
CMD ["node", "src/server.js"]
