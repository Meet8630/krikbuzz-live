# Krikbuzz Live architecture

Design for implementation. [SPEC §§1–8](docs/SPEC.md) define the organizer contract. [AGENTS.md](AGENTS.md) governs this repository. The choices below resolve gaps and adopt or refine §9. See the [wire contract](docs/API.md) and [phases and acceptance gates](docs/PLAN.md). No capacity or test results are implied.

**The durable unit of progress is one committed delivery.** A public match is a continuous channel. A game is one contest on that channel. The scoreboard, prediction window and game can change together while the channel and its sequence stay stable.

## Implementation status

The npm workspaces contain the Vite client, Express API and shared wire validators. Prisma migrations run separately from API startup. The account migration stores users in PostgreSQL and enforces unique normalized email at the database boundary. The match migration adds the relations below, including partial indexes, row checks and triggers protecting ball and roster history. Run `npm run db:seed` after deployment. A unique insert serializes first initialization, and only the transaction that creates the channel starts cycle 1. A separate optional admin insert never changes an existing account. See [admin setup](README.md#seeding-and-admin-access). The API issues one-hour JWTs and reads current roles and account status from PostgreSQL for protected actions. The client holds its session in memory. Compose provisions local PostgreSQL and Redis with loopback-only ports.

The API schedules deliveries, stores score frames and pending work, serves public match snapshots, player scorecards and ball history, and authorizes admin ticks. WebSocket delivery, prediction and chat commands, and worker processing remain future phases. The design below describes the complete target.

## Deployment and module ownership

A mobile-first React + TypeScript client built with Vite uses same-origin HTTPS and WSS. A TLS proxy serves hashed static assets, forwards `/api` and upgrades `/ws` to one Node.js application. Exclude both routes from the SPA fallback and caching. Allow long-lived connections and set idle timeouts above the heartbeat interval. Keep at least one replica running, including when there are no fans.

```text
React  ── HTTP ──► Express routes ──► application commands and queries
       ◄─ WSS ─── ws match rooms ◄── committed ball reader / event relay
                                         ▲             ▲
Node replica   scheduler ──► delivery transaction      Redis Pub/Sub
               workers ────► jobs / outbox ────────────┘
                              ↕                    ↕
                      PostgreSQL via Prisma     Gemini via server adapter
```

One versioned TypeScript server artifact contains routes, hub, scheduler and bounded worker pools. Replicas run the same modules. One primary database allows a single commit to decide the outcome of races between modules. Avoid synchronous service calls for scoring or delivery. Share TypeScript wire types and runtime validators with the client. Keep Prisma models and credentials server-side.

| Module | Owns | Boundary |
| --- | --- | --- |
| Identity | Users, token verification, roles | Supplies the authenticated principal to commands |
| Matches | Schedule, games, squads, innings, overs, immutable balls | Simulator proposes an outcome. A pure reducer validates and applies it |
| Predictions | Picks, settlement rules, leaderboard query | Operates on locked match state for writes and settled overs for reads |
| Community | Chat admission, moderation decision, accepted messages | Calls the AI adapter outside transactions |
| Intelligence | Commentary jobs, question parsing, trusted fact queries | Only this adapter talks to Gemini, with separate budgets per use |
| Realtime | Outbox relay, Redis notifications, ordered room readers, socket writers | Reads committed state, never mutates scores |
| Web | Match view, connection state, authentication, forms | Applies server snapshots and ordered events, never decides eligibility or points |

Application services own transaction lifetimes and pass one Prisma transaction client to each participating module. Use parameterized SQL for locking and reviewed SQL migrations for constraints outside Prisma's schema language. No direct table writes across modules outside the designated commands.

## PostgreSQL model

All IDs are UUIDs unless specified. `m` is a text match ID, `g` a game UUID, `i` an innings number, `o` an over number and `s` a match-wide BIGINT sequence. All sequence fields use BIGINT. Counts and positions are integers, times are UTC timestamptz, labels and enums are text with checks, and `?` denotes nullable. PK and UQ mean primary and unique keys. Child keys reference the indicated parent, with deletion restricted for historical data.

| Relation and key | Stored fields and constraints |
| --- | --- |
| users PK(id) | emailNormalized UQ, name, passwordHash, role (fan default or admin), enabled boolean, createdAt |
| matches PK(m) | lastSeq ≥ 0 initially 0, simulationSeed, nextDueAt, enabled boolean. Seed `demo` once |
| games PK(g), UQ(m,cycle), UQ(m,g) | m → matches, cycle ≥ 1, state ACTIVE or FINISHED, createdAt, endedAt?, result? (A, B, TIE). Partial unique (m) where ACTIVE |
| sides PK(g,side) | g → games, side A or B, teamName |
| players PK(g,side,position) | (g,side) → sides, position 1–11, displayName. Immutable roster for the contest |
| innings PK(g,i), UQ(g,i,side) | (g,side) → sides, i 1–2, state WAITING, ACTIVE or CLOSED, target?, runs, wickets, legalBalls, strikerPosition?, partnerPosition?, endReason?, endSeq?. Partial unique (g) where ACTIVE |
| overs PK(g,i,o) | (g,i) → innings, o 1–5, state PENDING, STARTED, SETTLED or VOID, firstSeq?, lastSeq?, legalBalls 0–6, runs ≥ 0, actualBucket? |
| balls PK(m,s) | (m,g) → games, (g,i,o) → overs, (g,i,side) → innings, (g,side,strikerPosition) → players, kind, batRuns, extras, wicket boolean, recordedAt, afterJson JSONB, formatVersion |
| predictions PK(g,i,o,userId) | (g,i,o) → overs, userId → users, bucket, submittedAt |
| chat_attempts PK(id) | userId → users, admittedAt. No message content |
| chat PK(id) | m → matches, userId → users, text, createdAt. Only approved messages |
| commentary PK(m,s) | (m,s) → balls, state QUEUED, LEASED, RETRY or DONE, attempts, availableAt, leaseUntil?, leaseToken?, line?, model?, completedAt? |
| outbox PK(id) | m → matches, kind, dedupeKey UQ, payload JSONB, createdAt, availableAt, leaseUntil?, leaseToken?, publishedAt?, attempts |

- Enforce one active game per enabled match and one active innings per active game at transaction completion via initialization and transition invariants. Partial indexes enforce the upper bounds. Derive the current pointers by these indexes. Side A bats first. Reference both active batter slots by composite roster FKs. Clear slots on closure. Target is null in innings one and while waiting, otherwise first total + 1.
- Validate nonnegative totals, wickets 0–10, legal balls 0–30, s positive and JSON-safe, and the outcome combinations below. Both bucket columns allow only `0-5`, `6-10`, `11+` when present. Only SETTLED has an actual bucket. PENDING and VOID have no deliveries. STARTED and SETTLED have ordered sequence bounds. Only DONE has a commentary line. Use database checks for row-local rules and reducer tests plus reconciliation for cross-row rules.
- Ball facts are immutable. `afterJson` stores the versioned, deterministic score after this ball and the next active view, including any result and prediction window. Never join historical frames to today's mutable state. Rebuild totals from the facts and compare against snapshots in an audit. Protect ball history from update/delete by the runtime role.
- Index balls by (g,i,o,s) and (g,side,strikerPosition), predictions by (g,userId), chat by (m,createdAt DESC,id DESC), attempts by (userId,admittedAt), and unfinished jobs and unpublished outbox rows by (availableAt,leaseUntil). The ball PK covers replay. Keep all deliveries across cycles. Expire old admission rows beyond the window and prune published outbox rows after a diagnostic retention period. Neither serves replay.
- The leaderboard is a projection over picks joined to overs, with one contribution per primary key. No incrementing points balance or per-fan writes on the delivery path. Never populate production with fixture scores, chat or AI responses. Seed only match configuration and the simulated rosters.

## Simulator and state machine

Use five overs per innings and two innings per game. Initialize a game with two squads, innings 1 ACTIVE and 2 WAITING, and ten PENDING overs. Openers are positions 1 and 2. The server uses SplitMix64 indexed by the stored match seed and the next match sequence. The match lock protects the cursor, and the two preceding committed deliveries determine whether an extra must become a dot ball. This caps consecutive extras at two across game boundaries. A retry after rollback or a different scheduler replica gets the same outcome. The seed is chosen once, stays server-side and requires no separate mutable generator state. The pure TypeScript reducer accepts the delivery, validates its kind and runs, and calculates both the closing score and next playable state.

The optional [player scorecard](docs/API.md#player-scorecard) folds immutable facts for the active game under repeatable read. Each fielding side uses a fixed one-over spell for roster positions 11, 10, 9, 8 and 7 in turn. This keeps bowler identity reproducible from the game, side and over already in each ball. Player totals require no writes on the tick path.

| Kind | Legal increment | Team runs | Batter and wicket |
| --- | --- | --- | --- |
| LEGAL | 1 | batRuns in 0, 1, 2, 3, 4, 6 | Credit striker, no wicket |
| WICKET | 1 | 0 | Dismiss striker, add one wicket |
| WIDE or NO_BALL | 0 | 1 extra | No bat runs or wicket |

Swap ends on odd bat runs. Replace a dismissed batter with the next unused position if play continues. Swap ends again after each sixth legal ball if continuing. No byes, runs off no-balls, free hits, complex dismissals, rain adjustments or super overs. All extras count toward the over, chase and run rate. Display overs as quotient and remainder of legal balls divided by six, e.g. 20 gives `3.2`. Run rate is zero before a legal ball, then runs × 6 / legal balls rounded half up to two decimals for display. Sum batRuns by roster identity for individual runs.

| State before | Event and guard | Transition within the delivery transaction |
| --- | --- | --- |
| No active game on first initialization | Start channel once | Create cycle 1, counters zero, first tick due within 2.5 s |
| ACTIVE innings | Delivery in over floor(pre-delivery legalBalls / 6) + 1 | PENDING → STARTED on first delivery of any kind. Record firstSeq once. Update lastSeq, totals and batter state |
| STARTED | Fewer than six legal balls and innings continues | Stay STARTED, even at zero legal balls after extras |
| STARTED | Sixth legal ball or innings ends | SETTLED once using all runs. If play continues, the next over remains PENDING until its first delivery |
| ACTIVE innings 1 | 10 wickets or 30 legal balls | Close innings 1, void remaining PENDING overs in it, activate innings 2 at zero with chase target |
| ACTIVE innings 2 | Target reached on any delivery, 10 wickets or 30 legal balls | Close and void as above. Finish game, save result and create the next ACTIVE cycle with fresh innings 1 and rosters immediately |

Evaluate termination after adding the delivery. Chase success takes precedence, then all out, then overs exhausted. Reaching the target gives B the win. Otherwise equal scores tie and a lower chase total gives A the win. Settle the terminal over exactly once even if two guards coincide. A started over with only a winning wide still counts. The terminal ball belongs to the closing game and innings. Its frame includes their final score and the new active view. No artificial ball, break, counter reset or history deletion occurs at either boundary.

## Commands and transaction boundaries

**Schedule and commit.** Target 2.5 s between deliveries, including rollover. Each replica watches persisted due times, with a short watchdog poll (100 ms) for missed wakeups. Each poll finishes before the next one starts. Shutdown waits for in-flight work. Automatic and admin triggers share this procedure. At READ COMMITTED use [PostgreSQL row locking](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS) on the match before reading mutable game state.

1. In a short Prisma transaction, lock the match with `SELECT ... FOR UPDATE`. Recheck enabled and due against the database clock after locking. Return unchanged if early. Never run catch-up bursts for time spent offline.
2. Read the active game, innings and over in that order. Allocate s = lastSeq + 1 under the lock. Reduce exactly one outcome, settle, transition and build the immutable frame. Persist the ball, projections, new lastSeq and nextDueAt (database tick time + 2.5 s) together.
3. Insert the unique commentary job and outbox records for the ball and any settlement. Keys include kind, match and ball sequence. Commit before notifying any listener. A rollback leaves every counter, job, due time and pick unchanged.
4. After commit wake the local room reader and relay immediately. A crash here leaves durable work. On ambiguous commit, re-read the schedule and sequence on the primary before retry. Bound lock waits and retry transient transaction failures with jitter. Monitor tick gaps, reserve DB pool capacity for ticks and hub reads, and keep provider calls, Redis and socket sends outside locks.

**HTTP history.** Sample the enabled match’s committed lastSeq once. Seek by the composite ball key in pages of 64 through that inclusive bound, checking contiguity before streaming each page. Backpressure pauses the reader without holding a database transaction. A missing row interrupts the response. Concurrent commits appear on the next request.

**Predictions.** The only eligible target is the earliest PENDING over of the ACTIVE innings. At initialization or an innings change this is over 1. Once over 1 starts it is over 2, including after an opening wide. During the last started over it is null until rollover. A completed over does not open two targets. The first over's window can be as short as one tick.

A fan submission takes the same match lock, re-reads the current cycle and target, checks any game precondition, validates the pick and inserts once. A unique conflict rejects even an identical retry. A submission that commits first is accepted. If the first delivery wins the lock and commits, the pick is late regardless of network arrival or client clock. No edits. The optional game precondition prevents a delayed request matching the same numbers in another cycle. Without it the required body identifies only the current game.

Bucket the over total at 5/6 and 10/11. Award 10 for exact, 3 for one step in either direction, 0 for two. Score a started partial over on actual runs. Void unstarted overs when the innings ends, including outstanding picks, with no points. Aggregate SETTLED picks per game across both innings. Sort by points descending then user UUID ascending, using ordinal ranks. Emit a leaderboard invalidation on settlement for that game, even on the final ball. Clients fetch authoritative standings and reset the active board on cycle change. This keeps settlement work independent of fan count.

**Read consistency.** Single statements or short repeatable-read snapshots return a coherent view and watermark for match listing, leaderboard and Q&A. History captures an upper bound then pages immutable rows through it. Use primary reads for cursors. No transaction spans a client transfer or model request.

## Realtime delivery and recovery

Outbox workers claim due rows in small transactions using `FOR UPDATE SKIP LOCKED` and expiring leases. Publish after claim commit, then mark published in a new transaction conditional on lease owner. Retry failures with backoff. A crash after publishing may repeat a notification. Use dedupe keys and stable entity IDs. Ball payloads need only m and s. Other payloads contain accepted chat, completed commentary or a board invalidation. Also dispatch locally after domain commits. [Redis Pub/Sub](https://redis.io/docs/latest/develop/pubsub/) can lose messages. It speeds cross-replica wakeups, while PostgreSQL retains the ordered stream.

Each replica has one reader per occupied room. Start it before accepting room subscribers, initialize its watermark from the primary and serialize drains. On a wakeup or every 200 ms, check lastSeq, then load missing rows in ascending order and enqueue to all subscribers. Coalesce redundant signals, serialize once per ball and share encoded frames. Do not advance the room cursor past a missing row. Polling repairs a lost final signal even when no newer delivery arrives.

### Raw WebSocket replay

1. Validate the upgrade and cursor. Pin the room and register a REPLAYING subscriber **before** sampling the authoritative high-water mark H. Record concurrent room deliveries in a per-socket ordered buffer keyed by s. Reject a cursor above H before completing the upgrade and release its subscription. On success complete the upgrade before writing frames. Starting at zero means all history.
2. A single writer streams `since < s ≤ H` by indexed keyset pages. Initialize its send cursor to since. Only queue the immediate successor and advance the send cursor once queued. Skip duplicate s values. A gap triggers a primary range read before any later frame.
3. Drop buffered entries through the send cursor. Drain the rest in order with the same successor rule. While awaiting I/O, stay REPLAYING and keep collecting. In one synchronous event-loop turn, check the buffer is empty and switch to LIVE. New room frames enter the same serialized writer. A reader behind H can safely repeat older rows.
4. Live gaps use the same repair. Cap per-socket queued bytes and buffered frames, pause page fetching on pressure and close persistently slow sockets with 1013. Ping and expire silent peers. Disconnect on unrecoverable read failures. One slow fan cannot hold a room open for writes to others.
5. The browser advances its own cursor only after applying a contiguous ball. Discard repeats and reconnect with the last applied sequence on gaps or disconnect, with bounded exponential backoff and jitter. Persist a cursor only alongside its matching view. A lost TCP connection cannot prove receipt. Reconciliation gives exactly one application per sequence despite retries.

For example, with since 40 and H = 43, signals for 43, 45, 44 during replay yield frames 41, 42, 43, 44, 45. The duplicate is discarded and 45 cannot overtake 44. Side events never move either cursor. Buffer side events during replay, then merge by entity identity or board version. Refresh recent chat, commentary and standings from HTTP on reconnect. A fresh page may start from a coherent match snapshot and subscribe from its lastSeq. A reconnect with an existing view must replay the gap.

## Trust boundaries and Gemini

- **Identity.** Validate bounded inputs. Normalize email, use a unique salted Argon2id hash with a maintained library and benchmark against [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id). Hash outside the insert transaction. Force fan on public creation. Provision admins separately via a restricted operational procedure. Verify signed bearer JWTs with pinned algorithm, issuer, audience, subject and expiry. Load current enabled user and role on protected requests. Use generic login failures, login throttling, TLS, restricted origins and text-only UI rendering. Keep tokens in memory. Keep credentials out of public DTOs and Vite configuration. Redact credentials, prompts and message bodies from logs.
- **Chat admission.** In a short transaction lock the user row, sample DB time t, count attempts in (t − 10 s, t], and admit a new row only below five. Scope per user across matches and replicas. Commit before moderation. Count admitted attempts even if blocked. Rejected excess attempts do not extend the window. Return 429 with time to earliest expiry. This remains enforceable during Redis loss.
- **Moderation.** Normalize for detection, reject obvious abuse locally, then require a schema-validated Gemini ALLOW verdict for remaining messages. Treat quoted text as untrusted data, disable tools and block unsafe content with 422. On timeout, ambiguous or malformed verdict, fail closed with 503. Only ALLOW permits a second transaction inserting chat and its outbox event. Never store or broadcast rejected text.
- **Commentary.** Claim a job with the same lease pattern as the relay. Pass only that immutable delivery's facts, excluding the next game, chat, history and external context. Gemini composes a single line using a constrained vocabulary of clauses valid for this outcome and placeholders for grounded values. Validate the whole line against that grammar, including entities, clause compatibility and length. Substitute trusted fields server-side. Reject new facts, numbers, markup and multiple lines. In one transaction conditionally mark the leased job DONE with the line and insert its unique event. A stale worker cannot overwrite it. Retry invalid output, outages and expired claims with capped backoff and alert on queue age. Show a pending indicator until success. Never label a deterministic description as completed AI commentary.
- **Ask.** Capture the active game, innings, target and lastSeq together at request start. This preserves the innings boundary even before the first ball of a chase. Gemini maps untrusted input to a closed intent and typed slots, with no database, browsing or tool access. Validate intent, scope and entity references against supported question forms. Reject ambiguous, compound unsupported, predictive, external or instruction-injection requests. Query only allowlisted aggregates over that game's immutable balls through the captured sequence. Use a deterministic renderer for every answer, including names, units, ties and numbers. For top scorer sum batRuns by player across the game, exclude extras and return all joint leaders. No batting data, unknown facts, invalid model output or unavailable provider yields the documented refusal. Never return free-form model prose or execute model-supplied SQL.
- **Isolation.** Use server-only secrets, separate timeouts, concurrency limits and quotas for each Gemini workload, with capacity reserved for commentary. Rate-limit expensive questions. Provider downtime delays commentary, prevents new chat publication and limits answers. It cannot block a tick or replay. Track pending coverage explicitly until every ball has one verified line.

## Operations and limits

Run reviewed migrations once before rollout. Use backwards-compatible frame readers during upgrades. Seed idempotently under a lock, fail readiness if schema or primary is unavailable and reserve health for process liveness. Stop ticking and sending new balls during a database outage. Resume from durable state, report the cadence breach and never synthesize missing play. Drain HTTP, close sockets for reconnect and release or expire worker leases on shutdown. Back up PostgreSQL and rehearse restoration with sequence reconciliation before reopening a channel. A stale restore must never reuse a published sequence.

Measure maximum delivery gap, transaction and lock time, commit-to-enqueue and client receipt latency, replay lag, queue depth, slow disconnects, event-loop delay, outbox age, moderation errors and missing commentary. Alert on a gap over 3 s, a live delivery over 1 s or persistent backlog. Correlate by match, game, sequence and request ID.

**At 100,000 fans** the likely first limits are per-process socket memory, file descriptors, event-loop write time and network egress. A 1 KiB frame every 2.5 s to 100,000 fans alone implies about 41 MB/s before TLS, side traffic or replay. A mass reconnect or board refresh can overwhelm database reads. Load-test to locate the actual bottleneck. Scale replicas behind an upgrade-aware balancer, reuse encoded frames, coalesce board reads by game and settlement, and share hot replay ranges. Measure before partitioning history or separating gateways. Redis adds no replay guarantee. Two-replica validation is G1. G2 and bonus work follow mandatory acceptance.
