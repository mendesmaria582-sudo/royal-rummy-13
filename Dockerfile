FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund --ignore-scripts

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV ENABLE_TUNNEL=false
ENV PORT=3002

EXPOSE 3002

CMD ["npm", "start"]
