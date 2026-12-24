# Build with the repository root as the context.
FROM node:22-bookworm AS sdk
WORKDIR /workspace
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --non-interactive
COPY .babelrc tsconfig.json rollup.config.js ./
COPY src/ ./src/
RUN yarn build && yarn build:rollup

FROM sdk AS studio
WORKDIR /workspace/demo
COPY demo/package*.json ./
RUN npm ci --no-audit --no-fund
COPY demo/ ./
ARG VITE_BASE_PATH=./
ARG VITE_ETH_MAINNET_RPC
ARG VITE_ETH_SEPOLIA_RPC
ARG VITE_TRON_MAINNET_HOST
ARG VITE_TRON_NILE_HOST
ARG VITE_TRON_SHASTA_HOST
RUN npm run type-check && npm test && npm run build

FROM nginx:alpine
COPY demo/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=studio /workspace/demo/dist/ /usr/share/nginx/html/
RUN nginx -t
EXPOSE 80
