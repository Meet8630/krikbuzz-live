# Krikbuzz Live API

Proposed wire contract for implementation. [SPEC §4](SPEC.md#4-required-contract-organizers-tests-use-it) fixes the methods, paths, request fields, specified response fields and WebSocket behavior. The status codes other than the mandated abuse response, unspecified response details, access policy and extensions below are project decisions. See [architecture](../ARCHITECTURE.md) for persistence and [acceptance tests](PLAN.md) for verification.

## Required routes

Send JSON with `Content-Type: application/json`. Protected HTTP requests use `Authorization: Bearer <token>`. Public reads and the read-only raw WebSocket are open to spectators. Use HTTPS and WSS in production. The public demo ID is always `demo`. Replace `:id` with the match ID, never a game ID.

| Method | Path | Access | Request | Success |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | Public | — | 200 `{"status":"ok"}` |
| POST | `/api/auth/signup` | Public | `{"email":"fan@example.org","password":"<password>","name":"Sam"}` | 201 `{"token":"<token>","user":{...}}` |
| POST | `/api/auth/login` | Public | `{"email":"fan@example.org","password":"<password>"}` | 200 `{"token":"<token>","user":{...}}` |
| GET | `/api/matches` | Public | — | 200 `{"matches":[...]}` |
| GET | `/api/matches/:id/balls?since=<seq>` | Public | Exclusive cursor | 200 `{"balls":[...]}` |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | Public | Native upgrade | 101 then JSON text frames, each ball has `"type":"ball"` and increasing integer `seq` |
| POST | `/api/matches/:id/predictions` | Fan | `{"innings":1,"over":2,"bucket":"6-10"}` | 201 `{"prediction":{...}}` |
| GET | `/api/matches/:id/leaderboard` | Public | — | 200 `{"gameId":"...","asOfSeq":42,"leaderboard":[...]}` |
| POST | `/api/matches/:id/chat` | Fan or admin | `{"text":"Great catch!"}` | 201 `{"message":{...}}` or **422 for abuse** |
| POST | `/api/matches/:id/ask` | Fan or admin | `{"question":"Who is the top scorer?"}` | 200 `{"answer":"..."}` |
| POST | `/api/matches/:id/simulate` | Admin | No body | 200 `{"matchId":"demo","lastSeq":42,"advanced":true}` |

Ellipses denote structures defined below. Times are UTC ISO 8601 strings. User, game and chat IDs are UUID strings. All sequences are match-scoped safe JSON integers. No extra envelope surrounds a required success response.

## Current availability

`GET /api/health` serves process liveness without a storage query. Signup and login use PostgreSQL. Both auth endpoints share a local limit of 20 attempts per IP per minute and return 429 with `Retry-After` when exceeded. After seeding, `GET /api/matches` exposes the active demo. Public ball history and the active game scorecard are available. Unknown and disabled matches return 404. `POST /api/matches/:id/simulate` checks the current admin role before looking up the match. It shares the automatic scheduler’s due-time check and returns 200 for both an advanced and an early tick. Predictions, chat, Ask, leaderboard and WebSocket delivery are pending.

## Identity and failures

- Normalize email by trimming and lowercasing. Validate email format, a trimmed name of 1–60 characters and a password of 8–128 characters without trimming it. Reject unknown write fields including `role`, `userId` and client score values. Signup always creates a fan. A returned user has `id`, `email`, `name`, `role` (fan or admin). Only that user's auth response includes their email. Tokens expire after one hour. Log in again on expiry.
- Require a JSON object for each body shown, limited to 16 KiB. Text lengths below count Unicode code points after trimming. Reject malformed JSON, wrong types, invalid ranges and duplicated query keys. No string coercion for numeric body fields.
- Errors use `{"error":{"code":"OVER_LOCKED","message":"This over has started."}}`. Codes are stable for client handling. Messages are safe for display. Never include raw exceptions, model prompts, secrets or hashes.

| HTTP | Example codes and handling |
| --- | --- |
| 400 | INVALID_INPUT, INVALID_CURSOR, INVALID_BUCKET |
| 401 | INVALID_CREDENTIALS or UNAUTHENTICATED for absent, invalid or expired credentials |
| 403 | FORBIDDEN for wrong role or disabled account |
| 404 | MATCH_NOT_FOUND or GAME_NOT_FOUND for unknown or mismatched IDs |
| 409 | EMAIL_TAKEN, STALE_GAME, OVER_LOCKED, TARGET_NOT_OPEN, ALREADY_PREDICTED, CURSOR_AHEAD |
| 413 / 415 | BODY_TOO_LARGE / UNSUPPORTED_MEDIA_TYPE |
| 422 | ABUSIVE_MESSAGE. No public write or frame |
| 429 | RATE_LIMITED with integer `Retry-After` seconds, rounded up |
| 503 | MODERATION_UNAVAILABLE or SERVICE_UNAVAILABLE. Retry with backoff |

## Match snapshots and immutable balls

Each match listing entry has `id`, `lastSeq` and `active` taken from the same database snapshot. On initial load the browser can render the current score immediately and subscribe from that sequence. On reconnect keep the last applied cursor through any snapshot refresh. A new game can have zero runs and a large lastSeq.

| Structure | Fields |
| --- | --- |
| Active | `gameId`, `cycle` (1-based), `teams` (object mapping A and B to names), `innings` (1 or 2), `score`, `target` (null in first innings), `predictionTarget` |
| Score | Integer `runs`, `wickets`, `legalBalls`, string `overs`, numeric `runRate` |
| Prediction target | `{"gameId":"...","innings":1,"over":2}` or null |
| Ball | Same object in history and WebSocket. The identifiers before `active` describe the delivery. `score` is the just-updated innings score. `active` is the playable state immediately after the entire transition |

Example of an opening wide, with an illustrative roster and IDs only.

```json
{
  "type": "ball",
  "matchId": "demo",
  "seq": 1,
  "gameId": "00000000-0000-4000-8000-000000000001",
  "cycle": 1,
  "innings": 1,
  "over": 1,
  "side": "A",
  "strikerPosition": 1,
  "strikerName": "A. Rao",
  "kind": "WIDE",
  "batRuns": 0,
  "extras": 1,
  "legal": false,
  "wicket": false,
  "recordedAt": "2026-12-25T12:00:00.000Z",
  "score": {"runs":1,"wickets":0,"legalBalls":0,"overs":"0.0","runRate":0},
  "endReason": null,
  "result": null,
  "active": {
    "gameId": "00000000-0000-4000-8000-000000000001",
    "cycle": 1,
    "teams": {"A":"Amber","B":"Blue"},
    "innings": 1,
    "score": {"runs":1,"wickets":0,"legalBalls":0,"overs":"0.0","runRate":0},
    "target": null,
    "predictionTarget": {
      "gameId":"00000000-0000-4000-8000-000000000001",
      "innings":1,
      "over":2
    }
  }
}
```

- `kind` is LEGAL, WICKET, WIDE or NO_BALL. The first two are legal. Wides and no-balls add one extra, consume a sequence and lock the over. Six legal balls complete an over. At 20 legal balls display `3.2`. Run rate uses runs × 6 / legal balls, rounded to two decimals, or zero at zero legal balls.
- `endReason` is null except on a closing delivery (TARGET_REACHED, ALL_OUT or OVERS_COMPLETE). `result` is null except on the final delivery of a game (A, B or TIE). At the innings break `active` switches to innings 2 and includes the target. At game end `active` switches to a fresh game, cycle + 1, innings 1. Keep the old result visible separately. The next ball uses the same match ID and seq + 1.
- The scheduler runs without admin intervention, aiming for a ball every 2.5 seconds and no gap above 3 seconds. Simulate requests a single due tick, returning the resulting high-water mark and whether it advanced. An early or competing request returns `advanced:false`. It cannot reset a game, supply an outcome or start another loop.

## Player scorecard

`GET /api/matches/:id/scorecard` is an additional public read. It returns `{"gameId":"...","asOfSeq":42,"players":[...]}` for the active game and the match cursor from one snapshot. The 22 players are ordered by side and position. Each entry includes `side`, `position`, `displayName`, `batting` and `bowling`. At rollover the new roster starts with zero figures.

- Batting fields are `runs`, `ballsFaced`, `fours`, `sixes`, `out` and `strikeRate`. Wides are excluded from balls faced. No-balls count as faced. Only runs off the bat count toward the batter. Strike rate is runs per 100 balls faced.
- Bowling fields are `runs` conceded, `legalBalls`, `overs`, `wickets`, `wides`, `noBalls` and `economy`. Positions 11 through 7 on the fielding team bowl overs 1 through 5 respectively. The bowler concedes all runs including extras and gets credit for each wicket. Economy is runs per six legal balls. Both rates round to two decimals and return zero with a zero denominator.

## History and subscription

`since` is the last **applied ball**. Both transports accept a single unsigned decimal integer in [0, 9007199254740991], default 0 if omitted. Reject negative, fractional, empty or unsafe values with 400 and future cursors with 409. Validate match and cursor before upgrade, reject disallowed browser origins with 403 and accept native clients without an Origin header. A browser that cannot inspect an upgrade failure can validate its cursor against the match listing.

- `GET /api/matches/demo/balls?since=40` returns every ball from 41 through the committed upper bound sampled for this request, in ascending sequence across all games. Return `{"balls":[]}` at the head. The server streams pages of up to 64 frames into the same JSON array with no total limit. Discard an interrupted response and retry from the last applied cursor.
- `/ws?matchId=demo&since=40` uses raw WebSocket with one JSON object per text frame. Server registers the replay listener before capturing the replay boundary. It sends the contiguous historical range, drains arrivals in sequence, then continues live. See the [handoff algorithm](../ARCHITECTURE.md#raw-websocket-replay). No subscribe message, custom handshake, Socket.IO framing or client acknowledgments required.
- Only `ball` changes the cursor. Merge repeats by (matchId,seq), reconnect on gaps and apply every missing ball before later live balls. Heartbeats are protocol ping/pong. Reject application writes on the socket (1008), use 1013 for sustained backpressure and 1011 for internal failures. Retry transient disconnects with jitter from the last applied ball.

| Side event | JSON frame shape | Consumer |
| --- | --- | --- |
| Commentary | `{"type":"commentary","matchId":"demo","ballSeq":42,"line":"..."}` | Attach by ballSeq even if late or in a previous game |
| Chat | `{"type":"chat","matchId":"demo","message":{...}}` | Merge by message ID with POST response and recent history |
| Leaderboard | `{"type":"leaderboard","matchId":"demo","gameId":"...","asOfSeq":42}` | Refresh that game's standings on settlement. Discard stale refreshes |

Side events have no top-level `seq`. They may repeat or arrive late. Reconnection guarantees replay of balls only. Re-fetch related data after reconnect and periodically reconcile missing commentary, chat and standings.

## Predictions and leaderboard

1. Read `active.predictionTarget` from the listing or latest ball. A null target closes the form. Use 1-based innings 1–2 and over 1–5. Only the first unstarted over of the active innings is eligible. The opening window starts at game or innings creation. Once over 5 starts, wait for the transition.
2. POST exactly `innings`, `over` and `bucket`. Buckets are exactly `0-5`, `6-10`, `11+`. The official body alone is sufficient. The web client also sends optional `X-Game-Id` from the target. A mismatch returns 409 STALE_GAME. Without the header the server resolves against the current game at lock acquisition.
3. A started or completed over returns 409 OVER_LOCKED. Other ineligible targets return 409 TARGET_NOT_OPEN. A second pick for an open target returns 409 ALREADY_PREDICTED. Refresh the snapshot on conflict. No edits. The successful prediction contains `gameId`, `innings`, `over`, `bucket` and `submittedAt`.
4. First delivery locks the over. At six legal balls or early innings end, score the actual total including extras. Exact earns 10, adjacent either way earns 3, opposite extremes earn 0. Unplayed overs are void. The leaderboard includes users with settled picks, including zero points. Return an empty array until settlement.
5. GET defaults to the current game's cumulative points across both innings. Rows have `rank` (1-based ordinal), `userId`, `name`, `points` in descending points then ascending user ID order. Optional `?gameId=<uuid>` retrieves that channel's historical board. `asOfSeq` is the game’s latest delivery sequence, or 0 before play. Key cached results by game ID.

## Chat and Ask

**Chat.** Accept 1–500 characters. Allow at most five admitted attempts per user in a rolling ten seconds across matches. An attempt exactly ten seconds old has expired. Admission precedes moderation, so blocked attempts consume a slot. Within quota, abuse returns 422 and moderation failure returns 503. Neither publishes or stores the text. Accepted messages have `id`, `userId`, `name`, `text`, `createdAt`. Chat follows the match across games.

**Ask.** Accept a question of 1–300 characters. Scope to the active game captured at request start. Support top scorer, current score, overs, run rate, target and runs needed. Use a validated intent, stored facts and server-formatted answers. Unsupported, unsafe, ambiguous or unverifiable questions, including unavailable AI classification, return HTTP 200 with `{"answer":"I can’t answer that from the recorded match data."}`. A database failure is a service error. Never substitute an invented statistic.

## Optional read extensions

These public reads keep the initial mobile load small. They do not modify the required history route.

| GET path | Response |
| --- | --- |
| `/api/matches/:id/recent` | `{"balls":[...],"commentary":[...]}` for the newest 30 committed deliveries in ascending order, with available commentary frames for those balls |
| `/api/matches/:id/chat` | `{"messages":[...]}` for the newest 50 approved messages in ascending (createdAt,id) order |
| `/api/matches/:id/commentary?since=<seq>&through=<seq>` | `{"commentary":[...]}` with completed commentary frames for (since,through] ordered by ballSeq. Both bounds required, maximum span 500, invalid ranges return 400 |

Merge recent reads by ID without advancing the subscription cursor. Request missing older lines in bounded ranges. Only the initial coherent snapshot or a contiguous ball can establish the live view.
