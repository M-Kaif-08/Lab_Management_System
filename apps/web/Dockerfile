FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY packages/contracts/package*.json ./packages/contracts/
COPY packages/db/package*.json ./packages/db/
COPY apps/api/package*.json ./apps/api/
COPY apps/web/package*.json ./apps/web/
RUN npm ci

COPY packages/contracts ./packages/contracts
COPY apps/web ./apps/web
COPY tsconfig.base.json ./

RUN npm run build --workspace=@lab/contracts
RUN npm run build --workspace=@lab/web

FROM nginx:alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
