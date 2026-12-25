# Krikbuzz Live

**Under development.** This repository currently contains the design, API contract and development plan. There is no runnable application yet.

Krikbuzz Live is a planned mobile-first cricket match centre where fans can follow the same simulated game, predict the next over and chat as play unfolds.

The live score will come from a **server-side ball simulator**. The proposed format gives each team up to five overs. When a game ends, the next one will start automatically on the same public match channel, `demo`. The simulator will aim for one delivery every 2.5 seconds.

## Planned features

- **Live scoreboard** with runs, wickets, overs, run rate and a ball-by-ball feed. Fans who lose their connection will be able to catch up on missed deliveries in order.
- **Predictions and standings** with one pick per fan per over. Fans will choose `0-5`, `6-10` or `11+` runs before the first delivery, then see their points on a live leaderboard.
- **Match chat** with AI moderation before publication and a limit of five messages per user in ten seconds.
- **Commentary and Ask the match** with one line of commentary per delivery. For questions like “Who is the top scorer?”, the server will calculate the answer from recorded play and decline questions the data cannot answer.
- **Accounts and accessibility** with server-enforced fan and admin roles, responsive layouts, keyboard navigation and screen-reader support.

## Planned technology stack

| Area | Technology | Purpose |
| --- | --- | --- |
| Web client | React, Vite, TypeScript | Mobile interface and live match views |
| Server | Node.js, Express, TypeScript | HTTP API, authentication, simulation and scoring |
| Real-time updates | `ws`, Redis Pub/Sub | Raw WebSocket connections and notifications between server instances |
| Storage | PostgreSQL, Prisma | Authoritative match history, user data, transactions and migrations |
| AI | Gemini | Commentary, chat moderation and question interpretation |

## Architecture overview

The proposed backend is a **modular monolith**. One deployable Node.js application will contain separate modules for identity, matches, predictions, chat, AI and real-time delivery.

1. The simulator generates a delivery. The scoring engine applies the cricket rules and calculates the updated score.
2. A single PostgreSQL transaction saves the ball, its sequence number, the updated match state and pending work for broadcast and commentary.
3. After the transaction commits, the WebSocket hub sends the ball to connected fans. A background worker requests Gemini commentary separately so the scoreboard never waits for AI.

Ball sequence numbers will keep increasing across games and server restarts. If a fan disconnects after ball 40, the browser can reconnect to `/ws?matchId=demo&since=40`. The server will replay stored balls starting at 41 before sending newer live deliveries, even if a new game began during the outage.

## Development roadmap

All seven milestones are planned.

- [ ] **M1 — Accounts and roles.** Set up the application, database, signup, login and authorization.
- [ ] **M2 — Live feed.** Build the simulator, scoring engine, scoreboard and automatic game rollover.
- [ ] **M3 — Real-time delivery.** Add WebSocket broadcasting, ordered replay and reconnect handling.
- [ ] **M4 — Predictions.** Lock picks on the first delivery, score each over and update standings.
- [ ] **M5 — Fan chat.** Add match rooms, rate limits and moderation.
- [ ] **M6 — AI.** Generate commentary in the background and answer questions using stored match facts.
- [ ] **M7 — Product quality and release.** Verify accessibility, mobile layouts, loading and error states, then test the deployed application.

The hackathon performance target is for every live ball to reach all 50 connected test clients within one second. This remains unverified.

## Project documents

- [Hackathon specification](docs/SPEC.md) — requirements and evaluation criteria
- [Architecture](ARCHITECTURE.md) — database design, match transitions and recovery
- [API contract](docs/API.md) — HTTP routes and WebSocket messages
- [Development plan](docs/PLAN.md) — assumptions, acceptance tests and benchmark procedure
