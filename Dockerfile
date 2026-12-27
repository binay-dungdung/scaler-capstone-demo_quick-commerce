# The live delivery demo as static files behind nginx. The build stage runs the unit tests, then builds; the image has
# only nginx and the built files. Where the API is comes from API_BASE_URL when the container starts, so one image
# serves every environment:
#
#   docker build -t live-delivery-demo .
#   docker run -p 127.0.0.1:4173:8080 -e API_BASE_URL=http://localhost:8000 live-delivery-demo
#
# Base images are pinned by digest, as the servers' are; Dependabot proposes the updates.
FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

# Runs as an unprivileged user on port 8080. The nginx image fills in the template's ${...} from the environment when
# it starts, which writes config.json and the Content-Security-Policy for this API and map.
FROM nginxinc/nginx-unprivileged:1.31-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e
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
