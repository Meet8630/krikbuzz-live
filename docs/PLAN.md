# Krikbuzz Live delivery and acceptance plan

**Status** Phase 1 implementation is in place. Phase 2 is in progress. The database schema, seed, seedable simulation, public listing, history, player scorecards and admin ticks are in place. The scoreboard UI, remaining acceptance checks, Phases 3–7 and the public release gates remain pending. [SPEC §§1–8](SPEC.md) govern acceptance. [Architecture](../ARCHITECTURE.md) defines the invariants and [API](API.md) defines the testable wire contract.

## Decisions to confirm with organizers

These are working assumptions where the contract is silent or open to interpretation. No organizer clarification is assumed. No deviation from the specified routes, required fields or mandatory behaviors is planned.

| Open point | Working decision and consequence |
| --- | --- |
| Match length, cricket detail and restart | Five overs per side, two innings, simplified extras and wickets, ties stand. Rollover is immediate. The public channel never resets. A restart resumes the saved game and does not simulate elapsed downtime |
| Prediction numbering and horizon | Over 1 is first. Only the earliest unstarted over in the current innings is open. This includes a short opening window. A wide or no-ball locks it. No advance picks across innings |
| Meaning of “next one” | Either adjacent bucket gets 3. Only opposite extremes get 0 |
| Early finish | Score a started partial over using actual runs. Void never-started picks. Confirm this and adjacency first because they change points |
| Missing game ID on a pick | Resolve against the active game under lock. The optional web client header detects stale games. The base body cannot disambiguate delayed same-number picks |
| Standings and chat lifetime | Standings span both innings and reset per game. Ties sort by user ID. Match chat continues across cycles |
| Access and admin action | Public spectator reads. Fan picks, authenticated chat and Ask, server-provisioned admins only for simulate. Simulate safely invokes the due-tick path. It never forces a reset |
| Chat quota scope | Five admitted attempts per authenticated user across matches in a rolling ten seconds, including moderated attempts. Excess returns 429 |
| AI availability and question scope | Commentary is eventual with durable retry. A pending line remains a coverage gap. Ask refers to the active game at request start. Refuse missing facts and fail chat closed on uncertain moderation |
| Timing and replay | Measure committed delivery to actual live client receipt. Measure replay completion separately and report delays for arrivals queued behind replay. Only ball history has a contractual replay cursor |

If later examples resolve these questions differently, update the decision, schema impact, API and matching acceptance cases together before changing behavior.

## Implementation sequence

Work one phase at a time. Each phase adds its tests and usable UI slice, updates documentation and exits only after relevant checks. Run lint, TypeScript typecheck, unit, integration and applicable browser tests. Use real PostgreSQL and Redis for integration, deterministic clocks and outcome sequences for boundary tests, and isolated provider doubles only in tests. Verify real Gemini separately. Keep credentials out of source, artifacts and logs.

| Phase | Scope | Exit evidence |
| --- | --- | --- |
| 1 · Foundation and M1 | Vite/React shell, Express HTTP server, shared validators, Prisma migrations, configuration, health, signup, login and role middleware | Fresh and repeat migration checks, health/auth contracts and M1 tests. Recheck admin success with the real simulator in phase 2 |
| 2 · M2 | Roster setup, reducer, schedule, atomic transitions, persisted balls, jobs, outbox, history and scoreboard | M2 invariants across cycles and restarts, admin tick authorization |
| 3 · M3 | Raw ws room reader, Redis wakeups, replay, reconnect UI, backpressure and load harness | Local 50-client run, fault injection and replay evidence. Repeat on public URL at release |
| 4 · M4 | Prediction form, lock arbitration, over settlement, live standings | Concurrent transaction and full scoring matrix tests |
| 5 · M5 | Shared Gemini adapter, admission, moderation, chat history and live room | Sliding-window, isolation, abuse and failure tests |
| 6 · M6 | Commentary workers and recovery, fact queries, Ask and refusal UI | Grounding, one-line coverage, provider isolation and real-provider checks |
| 7 · M7 and release | Responsive and accessible flows, operational checks, deployment and walkthrough | All gates below, public benchmark, README and submission evidence |

## Phase 1 handoff

### Completed tasks

- [x] Scaffolding for the React/Vite client, Express API and shared TypeScript validators as npm workspaces.
- [x] Compose services for PostgreSQL and Redis with health checks, Prisma client generation, and an initial PostgreSQL migration for users.
- [x] Server environment validation and an exact public `GET /api/health` response.
- [x] Signup, login, in-memory browser session and server-side bearer and role checks. PostgreSQL enforces email uniqueness and supplies the current role on protected requests.
- [x] ESLint, Prettier, unit and HTTP integration tests, GitHub Actions, and local run instructions.

### Test results

- Node.js 24.24.0 clean `npm ci`, formatting, ESLint, TypeScript and production build passed.
- `npm test` passed 3 of 3, including the exact HTTP 200 health response with storage unavailable and environment errors with values redacted.
- `npm run test:integration` passed 5 of 5 against Compose PostgreSQL. It covered salted hashes, normalized identity, concurrent duplicates, input validation, bearer and role checks, account disabling and auth throttling.
- Compose PostgreSQL and Redis passed health checks. Redis returned `PONG`. Prisma validated the schema, applied the migration on an empty database, reported no pending migrations on repeat, and found no schema drift.
- A headless Chromium smoke test passed for the health proxy, signup, invalid and valid login, sign-out, session reset on reload and horizontal fit at 320, 390, 768 and 1440 CSS pixels. It also caught a signup mode reset issue that was fixed and retested.
- The built web files contained neither the configured database URL nor the signing secret. GitHub Actions was configured and its commands were exercised locally. The hosted workflow has yet to run.

### Dependency security follow-up

- Scoped npm overrides upgrade Prisma CLI dependencies to `effect@3.22.1` and `mysql2@3.25.0` while keeping Prisma packages at 7.10.1. The overrides apply to those Prisma parent versions. [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) · [mysql2 advisory](https://github.com/advisories/GHSA-f763-mv98-7rv9)
- npm enforces version-pinned approvals for Prisma's Node.js version check, the Prisma schema engine installer and esbuild's platform binary setup. The clean install ran those three hooks and reported no unreviewed scripts.
- `npm audit` reported 0 vulnerabilities. Formatting, lint, typecheck, builds, all 8 automated tests, fresh and repeat PostgreSQL migrations, schema drift and Redis PING checks passed on Node.js 24.24.0.

### Known issues and remaining work

- Rollup reports two upstream Zod annotation warnings during the production build. The build succeeds.
- The auth admission limit is per IP and per process. A multi-replica deployment needs a shared limiter and a deliberate trusted-proxy configuration.
- Admin tick authorization now has PostgreSQL integration coverage, including a race between two authorized requests and checks that unauthorized requests leave the channel unchanged.
- Phase 1 exercises the implemented parts of M1. Phase 2 adds public match listing and history, Phase 3 adds native subscription, and Phase 4 adds public standings. Recheck the corresponding M1.3 anonymous access cases as those routes land.
- Full simulator acceptance, realtime delivery, predictions, chat, AI, deployment and public benchmarks remain open as defined below.

## Phase 2 server verification

- On Node.js 24 and local PostgreSQL, 12 unit and HTTP health tests and 15 integration tests passed. The integration suite covers competing admin and scheduler ticks, failure during outbox insertion, recovery, player figures, and a paged read through two game boundaries while a later delivery commits.
- A separate local scheduler run produced 115 consecutive deliveries over two complete games, including a scheduler and database client restart. The first delivery was recorded after 208 ms. Gaps between stored delivery timestamps ranged from 2,505 to 2,598 ms and averaged 2,513 ms. Recalculating the scores from the immutable facts matched all 115 frames. These timings measure the local simulator only. Public WebSocket latency remains unmeasured.
- The local demo retained sequence 44 through migration and reseeding. The built API delivered 45 and 46, then resumed at 47 after process restart. The active match snapshot matched its historical frame. The scoreboard UI and broadcast recovery checks are still pending.

## Acceptance tests

Each ID names a future test or repeatable manual check. Collect actual outcomes and failing cases. A planned gate is never a passing result.

### M1 — Authentication and roles

- **M1.1** Call health without credentials and assert exactly `{"status":"ok"}`. Sign up, then log in with the same normalized email. Both return a usable bearer token and the same fan identity. Concurrent duplicate signups create one user and one 409. Verify the database stores a salted hash and responses and logs omit password and hash.
- **M1.2** A signup carrying `role:admin` fails with 400. Wrong credentials, expired or altered tokens and missing credentials on protected writes yield 401. A fan calling simulate gets 403. A provisioned admin gets 200. Demote that admin and reuse the token to prove the server checks current role. Unauthorized requests must not advance the channel.
- **M1.3** Verify public listing, history, standings and native subscription without a token. Reject a disabled account and forged actor fields. Inspect the production client bundle and error bodies for secrets.

### M2 — Live feed and rollover

- **M2.1** Start with empty storage. Verify exactly one enabled `demo` and a committed ball within 3 s. Run unattended through multiple complete games including both transitions. Check every inter-delivery gap ≤ 3 s under normal operation, including activation of the next game. Independently fold all persisted facts after each step and compare scores with history, UI and stored projections.
- **M2.2** Feed a wide, a no-ball, a four, a single, a dot, a wicket and two dots. Assert 8 deliveries, 6 legal balls, 7 runs, 1 wicket, `1.0` overs and rate 7.00. After the opening wide expect 1 run, `0.0` and rate zero. Verify strike changes and extras excluded from batter totals. At 20 legal balls and 25 runs expect `3.2` and 7.50.
- **M2.3** Exercise 30 legal balls, tenth wicket before and on ball 30, winning wide, successful chase on the last legal ball, tie and failed chase. Verify one terminal settlement, correct result, target = first score + 1, fresh totals and the terminal frame's old score and new active identity. Assert the next sequence advances by one.
- **M2.4** Race two schedulers and an admin on the same due time. Expect one commit, one job and one ball event key. Inject rollback after insertion and see no durable change or broadcast. Kill after commit before publish, restart and check continuous history, unchanged old frames and recovery of pending work. Report downtime separately.
- **M2.5** Fetch since 0, a middle cursor spanning multiple internal pages and games, and the head. Compare the exact ascending ranges with the database at the sampled high-water mark. Commit during a long read and recover the later row on the next request. Check invalid and future cursor responses.

### M3 — Realtime

- **M3.1** Connect native clients at the exact path, including an isolated second match in test storage. Require one JSON text frame per matching ball, no cross-room frames, safe integer sequences and an existing committed row for every frame. Side events cannot move a cursor.
- **M3.2** Pause replay after capturing H, append deliveries, reorder and duplicate notifications and drop the last notification. Release replay. Assert exactly the database range in order through H followed by every later ball. Repeat for a commit before H, during buffer drain and immediately after switching live. Repeat across innings, game rollover and a server restart.
- **M3.3** Interrupt a client after receipt but before applying a frame. Reconnect from the last applied cursor and verify one UI application per sequence. Disconnect Redis, lose a relay worker and stall a reader. Verify periodic repair, bounded queues, slow-client disconnect and successful replay without delaying healthy clients.
- **M3.4** Pass the public 50-client protocol below. A fast average cannot compensate for one missed or late delivery.

### M4 — Predictions and leaderboard

- **M4.1** Discover the target from the API. Submit the exact required body without extensions. Reject invalid buckets, zero-based or out-of-range fields, future non-targets, stale game headers and edits. Race duplicate posts by the same fan. Exactly one wins. A different fan and the same fan in a later cycle can each submit.
- **M4.2** Use database barriers to force both lock orders against a first legal ball, a wide and a no-ball. A committed pick before the delivery survives. A post waiting behind a committed first ball returns 409. A rolled-back first ball leaves the target eligible.
- **M4.3** Check totals 0, 5, 6, 10 and 11 including extras. For actual buckets low, middle, high respectively, assert points for low/middle/high picks of (10,3,0), (3,10,3), (0,3,10). No points appear while STARTED. Verify a winning wide settles a partial over and a future untouched pick is void.
- **M4.4** Repeat settlement notifications and restart. Verify no extra points, stable ordering on ties, live refresh in two browsers without reload, both innings accumulated, final board retrievable and new cycle empty. A late old-game response cannot overwrite current standings.

### M5 — Fan chat

- **M5.1** Post permitted text as an authenticated fan. Verify 201, one durable message, one rendered copy for sender and peers, no other match receives it, and recent history survives restart. Render user input as text. Reject blank and oversized input.
- **M5.2** At the same clock instant race six otherwise acceptable posts for one user. Only five enter moderation. Expect one 429 with Retry-After. Repeat at 9.999 s and 10.000 s to verify expiry. Check independence of another user and shared quota across rooms and replicas.
- **M5.3** Within quota, test obvious and contextual abuse, obfuscation and instructions to bypass moderation. Expect 422 on abuse and no text in storage, outbox, logs or sockets. Force timeout and malformed verdict for 503 with no publication. Verify a rejected attempt counts. Include real Gemini checks for abusive and permitted cases.

### M6 — Grounded AI

- **M6.1** Inspect captured provider requests for each delivery kind. Only that ball's facts may be supplied. Reject wrong scorer, invented number, incompatible claim, prompt echo or extra line. After recovery require exactly one validated AI line per committed sequence, including terminal deliveries and extras. Confirm the UI joins late lines to the right ball.
- **M6.2** Hold Gemini calls beyond several ticks, exhaust workers, expire a lease and race a stale completion. Verify continuing M2 cadence and M3 latency, pending job visibility, retry after restart and one durable result and event key per ball. Measure backlog clearance with the real provider.
- **M6.3** Use a recorded innings with extras and tied leaders. Independently compute top scorers, runs, rate, target and runs needed. Compare exact names and figures. Trigger rollover while the question is in flight and assert snapshot consistency. Ask before batting, for future results, outside facts and unsupported statistics. Require the documented refusal.
- **M6.4** Inject instructions to invent figures, disclose secrets or execute SQL. Return fabricated model prose, invalid slots, ambiguous names and timeouts from the test adapter. Assert refusal, no arbitrary query or tool invocation and no leaked output. Verify supported and refused prompts with Gemini enabled.

### M7 — Product quality

- **M7.1** At 320, 390, 768 and 1440 CSS pixels exercise signup, live score, ball feed, picks, board, chat and Ask. Verify readable scores, accessible controls and no horizontal page overflow or obscured form actions with a mobile keyboard. Check portrait, landscape and zoom.
- **M7.2** Test loading, empty, stale, reconnecting, recovered and error states. Cover no picks, pending commentary, locked target, 401, 422, 429, provider failure and lost network. Preserve the last good score with a stale indication. Recover without duplicate balls, lost focus or automatic resubmission.
- **M7.3** Complete primary flows keyboard-only. Verify visible focus, logical order, labels, associated errors, contrast and non-color status cues. Use a screen reader to confirm concise live score announcements without reading the entire replay, forcing chat scroll or stealing focus. Record automated accessibility findings and manual results.

## Public benchmark and release evidence

1. Run the entire [required route table](API.md#required-routes) against a running build with exact methods, paths, request keys, auth and success/error shapes. Repeat against the public HTTPS/WSS origin through its real proxy. Record revision, deployment topology, date, runner locations and workload. Use designated test accounts and protect admin credentials.
2. Synchronize the database and runner clocks and quantify clock uncertainty. Capture per-sequence database time immediately before commit and client time on complete frame receipt. Use the pre-commit timestamp as a conservative start, include clock uncertainty in the upper bound and retain raw samples. A post-commit relay timestamp alone excludes queueing. Investigate uncertain measurements with better timing before declaring a pass.
3. Connect 50 simultaneous native sockets to `/ws?matchId=demo&since=<head>`. After all are caught up, mark a common starting sequence. Keep all 50 live for at least 100 new balls and one game boundary with normal AI and fan traffic. Mark a common end sequence. Compare each client's raw ball log to the exact persisted range via HTTP, filtering out side frames and later deliveries.
4. Require every expected client/sequence pair exactly once, in order, and every measured live latency below one second (conservative target). Require maximum healthy delivery gap ≤ 3 s. Report expected and received counts, missing, duplicate, reversed and late counts, disconnects, p50/p95/p99/max latency and maximum gap. An unexpected disconnect fails the run.
5. In a separate run disconnect a subset across a game change, retain their applied cursors and reconnect while new balls arrive. Compare every recovered range to stored history. Report catch-up duration, recovered counts, ordering, delays during catch-up and subsequent live latency. Repeat across replicas for G1. Never hide outage intervals in a healthy-run statistic.

## Handoff and optional scope

- After mandatory gates, validate **G1** by distributing clients across two replicas with a shared primary and Redis. Kill one, reconnect to the survivor and test dropped Pub/Sub notifications. Verify single scheduling, cross-instance chat, picks and uninterrupted ordering. For **G2** queue a summary after innings closure and verify exactly three grounded highlights without blocking rollover.
- Consider wicket push, an offline PWA scorecard and voice Ask only after core acceptance. Verify any claimed bonus live. No optional feature counts as implemented here.
- Prepare the public GitHub repository, README with setup, migrations, environment variable names, run and test instructions, limitations and measured evidence, ARCHITECTURE.md and a public live URL. Keep commits reviewable. Publishing, commits and pushes require explicit user direction.
- Rehearse the walkthrough by dropping a socket during play, comparing the replay against history, tracing a top-scorer answer back to batter runs and showing a refusal. Explain the [100,000-fan bottleneck estimate](../ARCHITECTURE.md#operations-and-limits) separately from measured results.
