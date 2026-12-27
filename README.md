# Live delivery demo

A demo client for the [Quick Commerce backend](https://github.com/binay-dungdung/scaler-capstone-backend_quick-commerce); the backend is the project, this app only shows its live
updates working end to end. A small React app that shows one order going from the customer's phone to their door, live. One browser window has
three panels, each logged in as its own account:

| Panel | Account (from `npm run seed`) | What it does |
| --- | --- | --- |
| Customer | `binay.demo@example.com` | Orders milk with cash on delivery, then follows the order: each step as it happens, the promised time, and the rider on a map with how far away they are |
| Store | `binay.demo.operator@example.com` | A board of the store's orders that moves by itself; the operator starts picking and marks the order packed |
| Rider | `binay.demo.rider@example.com` | Starts a shift, gets the order when the assignment job picks them, picks it up and rides to the customer; the ride is simulated and every point is sent to the API as a phone's GPS would be |

The password of all three is `live-delivery-demo` (set `DEMO_PASSWORD` when seeding to change it).

Everything on screen comes from the backend's live update streams, not from polling:

| Panel | Stream | Events used |
| --- | --- | --- |
| Customer | `GET /api/v1/orders/{orderId}/updates` | `order`, `delivery`, `rider-location`, `end` |
| Store | `GET /api/v1/admin/orders/updates?storeId=` | `order`, `delivery` |
| Rider | `GET /api/v1/riders/me/updates` | `current-delivery` |

## Run it

The backend must be running and must allow the demo's origin with `CORS_ALLOWED_ORIGINS`. The backend's Docker stack
already allows `http://localhost:4173` (this demo's container) and `http://localhost:5173` (`npm run dev`).

Clone the two repos next to each other; `npm run seed` finds the backend's `compose.yaml` there (set `COMPOSE_FILE`
otherwise):

```shell
git clone https://github.com/binay-dungdung/scaler-capstone-backend_quick-commerce.git
git clone https://github.com/binay-dungdung/scaler-capstone-demo_quick-commerce.git
```

With everything in Docker (the backend's `docs/local-setup.md`, "Run everything in Docker"), the backend's compose file
runs this demo's published image under the `demo` profile:

```shell
cd scaler-capstone-backend_quick-commerce
docker compose --profile demo up -d --wait
cd ../scaler-capstone-demo_quick-commerce && npm ci && npm run seed
open http://localhost:4173
```

While changing the demo, run it from source instead (Node.js 22), with the backend stack up without the profile:

```shell
npm ci
npm run seed            # once per database
npm run dev             # http://localhost:5173
```

Against a server started with `mvn spring-boot:run` (port 8080, no nginx), start the server with
`CORS_ALLOWED_ORIGINS=http://localhost:5173`, set `apiBaseUrl` in `public/config.json` to `http://localhost:8080`, and
seed with `API_BASE_URL=http://localhost:8080 npm run seed`.

Then:

1. Log in on all three panels.
2. Rider: **Start shift**.
3. Customer: pick a few items and **Place order**. The store's board shows it under New at once.
4. Store: **Start picking**, then **Packed**. The customer sees each step; the rider gets the order within about
   15 seconds (the assignment job's interval).
5. Rider: **Picked up**, choose a speed, **Start the ride**. The customer's map shows the rider moving, with the line to
   the door and the distance shrinking.
6. Rider: **Handed over** at the door. The customer sees Delivered and their stream ends.

`npm run seed` can run again at any time; it keeps what is already there. It works on an empty database or after the
Postman walkthroughs, which need an empty database, so run those first.

## How it reads the streams

A browser's `EventSource` cannot send an `Authorization` header, and the API takes only bearer tokens (no cookies), so
`src/live/liveStream.ts` reads the streams with `fetch` and parses the `text/event-stream` format itself
(`src/live/sseParser.ts`). It does what `EventSource` does, and what the API asks of a client:

- sends `Last-Event-ID` when it reconnects; a `204` answer means the order finished and the client saw it, so it stops
- reconnects after the server's `reconnect` event or a dropped connection, after the server's `retry` time plus a
  random part, so clients cut off together do not all come back at once
- renews the access token when the server says it is expiring or answers `401`, and stops when the session has ended
- waits for `Retry-After` on `429 TOO_MANY_STREAMS` and `503 LIVE_UPDATES_FULL` / `LIVE_UPDATES_NOT_READY`, backs off
  exponentially with jitter while the API cannot be reached, and gives up on `403` and `404`
- treats a connection silent for three heartbeats (45 seconds) as dead, since a proxy can hold a half-open one

Tokens are kept only in memory (`src/api/session.ts`), never in `localStorage`, so reloading the page logs every panel
out. A refresh token works once, so refreshes are single-flight: callers that need a new token at the same moment share
one request.

## Settings

The app reads `/config.json` when it starts, so one build works anywhere. `npm run dev` serves `public/config.json`.
The Docker image writes it from environment variables:

| Variable | Default | What |
| --- | --- | --- |
| `API_BASE_URL` | `http://localhost:8000` | Where the browser calls the API; also the only API address the page's Content-Security-Policy lets it call |
| `DEMO_ADDRESS`, `DEMO_LATITUDE`, `DEMO_LONGITUDE` | a flat in Indiranagar, Bengaluru | Where the customer's orders go |
| `MAP_TILE_URL`, `MAP_TILE_ORIGIN` | OpenStreetMap's tile server | The map tiles, and the origin the Content-Security-Policy allows images from |

OpenStreetMap's public tiles are fine for a demo; their usage policy rules out heavy use, so a real deployment points
`MAP_TILE_URL` at a tile provider it has an account with.

## Checks

```shell
npm run typecheck
npm test               # Vitest: the SSE parser, the stream client, the session, and the order, board and route logic
npm run build
```

CI (`.github/workflows/ci.yml`) runs the same three on every pull request and push, then builds the image for amd64
and arm64 (the Dockerfile runs the tests again) and, from main and `v*` tags, publishes it to
`ghcr.io/binay-dungdung/live-delivery-demo`. The package starts private on GitHub; make it public (package settings) so
the backend's compose file can pull it without logging in, or run `docker login ghcr.io` first.
