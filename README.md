# Krikbuzz Live

**Current build.** The React client supports signup and sign-in. The Express API also serves health, live match snapshots, ordered ball history, player scorecards and an admin-only simulation endpoint.

Krikbuzz Live is a planned mobile-first cricket match centre where fans can follow the same simulated game, predict the next over and chat as play unfolds.

The **server-side simulator** gives each team up to five overs and starts the next game automatically on the same public channel, `demo`. While the API runs, it targets one delivery every 2.5 seconds. PostgreSQL retains the game state and delivery sequence across restarts.

## Planned features

- **Live scoreboard** with runs, wickets, overs, run rate and a ball-by-ball feed. Fans who lose their connection will be able to catch up on missed deliveries in order.
- **Predictions and standings** with one pick per fan per over. Fans will choose `0-5`, `6-10` or `11+` runs before the first delivery, then see their points on a live leaderboard.
- **Match chat** with AI moderation before publication and a limit of five messages per user in ten seconds.
- **Commentary and Ask the match** with one line of commentary per delivery. For questions like “Who is the top scorer?”, the server will calculate the answer from recorded play and decline questions the data cannot answer.
- **Accounts and accessibility** with server-enforced fan and admin roles, responsive layouts, keyboard navigation and screen-reader support.

## Planned technology stack

| Area              | Technology                   | Purpose                                                              |
| ----------------- | ---------------------------- | -------------------------------------------------------------------- |
| Web client        | React, Vite, TypeScript      | Mobile interface and live match views                                |
| Server            | Node.js, Express, TypeScript | HTTP API, authentication, simulation and scoring                     |
| Real-time updates | `ws`, Redis Pub/Sub          | Raw WebSocket connections and notifications between server instances |
| Storage           | PostgreSQL, Prisma           | Authoritative match history, user data, transactions and migrations  |
| AI                | Gemini                       | Commentary, chat moderation and question interpretation              |

## Architecture overview

The proposed backend is a **modular monolith**. One deployable Node.js application will contain separate modules for identity, matches, predictions, chat, AI and real-time delivery.

1. The simulator generates a delivery. The scoring engine applies the cricket rules and calculates the updated score.
2. A single PostgreSQL transaction saves the ball, its sequence number, the updated match state and pending work for broadcast and commentary.
3. After the transaction commits, the WebSocket hub sends the ball to connected fans. A background worker requests Gemini commentary separately so the scoreboard never waits for AI.

Ball sequence numbers keep increasing across games and server restarts. If a fan disconnects after ball 40, the browser can reconnect to `/ws?matchId=demo&since=40`. The server will replay stored balls starting at 41 before sending newer live deliveries, even if a new game began during the outage.

## Development roadmap

See [the delivery plan](docs/PLAN.md) for implementation status and verification results.

- [x] **M1 — Accounts and roles.** Signup, login and server-side access checks protect simulation.
- [ ] **M2 — Live feed.** The simulator and automatic rollover run on the server. The API serves history and player statistics. The scoreboard UI is pending.
- [ ] **M3 — Real-time delivery.** Add WebSocket broadcasting, ordered replay and reconnect handling.
- [ ] **M4 — Predictions.** Lock picks on the first delivery, score each over and update standings.
- [ ] **M5 — Fan chat.** Add match rooms, rate limits and moderation.
- [ ] **M6 — AI.** Generate commentary in the background and answer questions using stored match facts.
- [ ] **M7 — Product quality and release.** Verify accessibility, mobile layouts, loading and error states, then test the deployed application.

The hackathon performance target is for every live ball to reach all 50 connected test clients within one second. This remains unverified.

## Run locally

Use Node.js 24 LTS (see `.nvmrc`), npm 11.21.3 or later, and Docker with Compose. Run these commands from the repository root.

```sh
npm ci
cp .env.example .env
openssl rand -hex 32
```

Set `JWT_SECRET` in `.env` to the generated value. The example database credentials and loopback ports are for local development. Update the URLs in `.env` when changing the published PostgreSQL or Redis ports. The API defaults to `127.0.0.1:3000`. Vite proxies `/api` to that loopback address using the configured `PORT`.

```sh
docker compose up -d --wait
npm run db:deploy
npm run db:seed
npm run dev
```

Open <http://localhost:5173> to create an account and sign in. Check the API with `curl -fsS http://127.0.0.1:3000/api/health`. It returns HTTP 200 with `{"status":"ok"}` and measures process liveness. Check `GET /api/matches` twice a few seconds apart to see the sequence advance. Use `GET /api/matches/demo/balls?since=0` for all deliveries or pass your last applied sequence for just the missed deliveries. `GET /api/matches/demo/scorecard` returns current batting and bowling figures. Redis is provisioned for later realtime work.

### Seeding and admin access

`npm run db:seed` creates the enabled `demo` channel with two simulated squads, the first game, two innings and ten pending overs in one transaction. Repeating it preserves the schedule, sequence and existing game. The seed creates no deliveries. Only the running API advances play. Commentary and outbox records accumulate until their workers are implemented.

For a reproducible sequence on a fresh database, set `SIMULATOR_SEED=42` when running `npm run db:seed`. Valid seeds are integers from 0 through 2147483647. PostgreSQL chooses a seed if omitted and assigns one to each existing channel during migration. Reseeding leaves that value untouched. With the same seed and initial state, delivery outcomes repeat. Game IDs and timestamps are independent. After downtime the scheduler plays one due ball and resumes the 2.5-second cadence.

Public signup creates fans. To provision an admin before opening registration, inject `ADMIN_EMAIL` and `ADMIN_PASSWORD` into the seed process only. Use a unique randomly generated password of 16–128 characters from a secret manager. `ADMIN_NAME` is optional and defaults to `Administrator`. Omit all three to skip provisioning. Keep these credentials out of source control, shell history, client builds and application logs.

A partial configuration, invalid input, or collision with a fan or disabled account fails the seed. An existing enabled admin keeps its password and name. Reseeding cannot rotate credentials or promote an account. Use the standard login endpoint for either role. Signed bearer tokens expire in one hour and the server checks current access in PostgreSQL on each protected request.

`npm run build` compiles the API and builds the static web assets. `npm run start -w @krikbuzz/api` starts the built API. The web build is in `apps/web/dist` and expects same-origin API routing. Stop the local services with `docker compose down`. The PostgreSQL volume retains data.

### Checks and migrations

The root manifest pins install-script approvals to the reviewed versions of `prisma`, `@prisma/engines` and `esbuild`. Run `npm install-scripts ls` to see scripts awaiting review. When updating one of these packages, inspect its new lifecycle hook before re-approving that package. npm enforces the allowlist during installation.

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run db:validate
docker compose exec -T redis redis-cli ping
```

Integration tests seed and advance `demo`. Use a dedicated migrated PostgreSQL test database without a running simulator. With the default local Compose environment, create and migrate a separate test database before running them.

```sh
docker compose exec -T postgres createdb -U krikbuzz krikbuzz_test
export TEST_DATABASE_URL=postgresql://krikbuzz:local-dev-only@127.0.0.1:5432/krikbuzz_test
DATABASE_URL="$TEST_DATABASE_URL" npm run db:deploy
DATABASE_URL="$TEST_DATABASE_URL" npm run db:deploy
npm run test:integration
```

Create migrations with `npm run db:migrate -- --name <name>` against a development database. Review the SQL and apply committed migrations with `npm run db:deploy`. Use `npm run format` to apply the formatter.

## Project documents

- [Hackathon specification](docs/SPEC.md) — requirements and evaluation criteria
- [Architecture](ARCHITECTURE.md) — database design, match transitions and recovery
- [API contract](docs/API.md) — HTTP routes and WebSocket messages
- [Development plan](docs/PLAN.md) — assumptions, acceptance tests and benchmark procedure
