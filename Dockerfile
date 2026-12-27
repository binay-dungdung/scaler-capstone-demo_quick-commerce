# The live delivery demo as static files behind nginx. The build stage runs the unit tests, then builds; the image has
# only nginx and the built files. Where the API is comes from API_BASE_URL when the container starts, so one image
# serves every environment:
#
#   docker build -t live-delivery-demo .
#   docker run -p 127.0.0.1:4173:8080 -e API_BASE_URL=http://localhost:8000 live-delivery-demo
#
# Base images are pinned by digest, as the servers' are; Dependabot proposes the updates.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

# Runs as an unprivileged user on port 8080. The nginx image fills in the template's ${...} from the environment when
# it starts, which writes config.json and the Content-Security-Policy for this API and map.
FROM nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV API_BASE_URL=http://localhost:8000 \
    DEMO_ADDRESS="Flat 4B, 12th Main, HAL 2nd Stage, Indiranagar, Bengaluru 560038" \
    DEMO_LATITUDE=12.9716 \
    DEMO_LONGITUDE=77.6412 \
    MAP_TILE_URL="https://tile.openstreetmap.org/{z}/{x}/{y}.png" \
    MAP_TILE_ORIGIN=https://tile.openstreetmap.org \
    NGINX_ENVSUBST_FILTER="^(API_BASE_URL|DEMO_|MAP_TILE_)"
EXPOSE 8080
# 127.0.0.1, not localhost: that can mean ::1, and nginx here listens on IPv4 only
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1
