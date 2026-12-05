FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev
COPY . .
RUN mkdir -p data && chmod 700 data
CMD ["node", "index.js"]
