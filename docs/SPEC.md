# Krikbuzz Live — Hackathon Specification

> Your problem statement · Full Stack Developer · Build
>
> **Source of truth:** Sections 1–8 contain the hackathon problem statement, required API contract, requirements, evaluation rubric and submission requirements. Section 9 contains proposed project conventions, not additional requirements from the organizers. If a convention conflicts with the official contract, the official contract takes precedence.

## 1. Overview

India watches cricket on its phone. When a match is on, millions of fans open the same screen at the same second: the score must update in under a second for everyone, a fan who loses network must catch up without missing a ball, and the app should feel alive with commentary, predictions and chat. Build **Krikbuzz Live**: a real-time match centre that any fan would keep open through a match.

## 2. Architecture Expected

- Web client (mobile-first) with a live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat and "Ask the match".
- API (auth, matches, predictions, chat, ask) and a **WebSocket** hub that fans out every ball to every connected fan.
- A ball simulator (you build it) that drives an **always-live demo match** with id `demo`, at least one ball every 3 seconds, looping forever.
- Persistent storage for users, balls, predictions and chat. An LLM for commentary, Q&A and moderation (Gemini, Groq, OpenRouter, Bedrock...).

## 3. Tech Stack

Any. Suggested: Next.js or React, Node (Express or NestJS) or Python (FastAPI) or Java (Spring Boot), Postgres or MongoDB, `ws` / Socket.IO / native WebSockets, Redis for pub/sub if you scale out.

## 4. Required Contract (Organizers' Tests Use It)

| Method | Endpoint | Request body / parameters | Required response or behavior |
| --- | --- | --- | --- |
| GET | `/api/health` | — | `{"status":"ok"}` |
| POST | `/api/auth/signup` | `{"email":"...","password":"...","name":"..."}` | `{"token":"...","user":{...}}` |
| POST | `/api/auth/login` | `{"email":"...","password":"..."}` | `{"token":"...","user":{...}}` |
| GET | `/api/matches` | — | Match listing |
| GET | `/api/matches/:id/balls?since=<seq>` | Last received sequence number | `{"balls":[...]}`, every ball after `seq` |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | Match ID and last received sequence | Every ball is a JSON message with `"type":"ball"` and an increasing integer `"seq"` |
| POST | `/api/matches/:id/predictions` | `{"innings":1,"over":2,"bucket":"6-10"}` | Accept a valid prediction before the requested over starts |
| GET | `/api/matches/:id/leaderboard` | — | Leaderboard |
| POST | `/api/matches/:id/chat` | `{"text":"..."}` | Create a chat message; abuse must be blocked with HTTP 422 |
| POST | `/api/matches/:id/ask` | `{"question":"..."}` | `{"answer":"..."}` |
| POST | `/api/matches/:id/simulate` | — | Admin only |

Authentication uses bearer tokens.

Prediction buckets must be exactly:

- `0-5`
- `6-10`
- `11+`

The public demo match ID must be exactly `demo`.

Preserve the specified HTTP methods, paths, request field names and required response fields. Example values in the table are illustrative.

## 5. Core Requirements

### Mandatory

#### M1 — Auth and Roles

Sign up and log in; roles fan and admin enforced on the server.

#### M2 — Live Feed

Every delivery stored with a sequence number; scoreboard with runs, wickets, overs (legal balls only) and run rate, correct to the ball.

#### M3 — Realtime

WebSocket fan-out to every fan of a match within 1 second; a reconnecting client sends its last `seq` and gets every missed ball, in order, before live ones.

#### M4 — Predictions

Before each over, fans predict the runs bucket for the next over. Locked when the over starts, one prediction per fan per over, scored after the over (10 for the right bucket, 3 for the next one), live leaderboard.

#### M5 — Fan Chat

Realtime chat per match, a rate limit (5 messages per 10 seconds), and AI moderation that blocks abuse (HTTP 422).

#### M6 — AI

- (a) One line of AI commentary for every ball, generated from the ball data only and never blocking the live feed.
- (b) "Ask the match" answers questions like "who is the top scorer?" from your stored data, never inventing a number, and refusing what the data can't answer.

#### M7 — Product Quality

Responsive mobile UI, loading, empty and error states, keyboard and screen-reader basics.

### Good to Have

- **G1:** Scale the WebSocket hub across 2 instances with Redis pub/sub.
- **G2:** An AI innings summary with 3 highlights when an innings ends.

## 6. Bonus Features

- Push notifications for wickets.
- A PWA that works offline for the scorecard.
- Voice "Ask the match".

## 7. Evaluation Checklist

| Area | What the judges look for | Points |
| --- | --- | ---: |
| Auth and roles | Secure auth, roles on the server | 10 |
| Live feed and data model | Sequenced balls, replay, correct scorecard | 12 |
| Realtime | Our test: 50 clients on your live link, every ball to every client within 1 s; reconnect replay | 20 |
| Predictions and leaderboard | Locking, scoring, no double predictions | 15 |
| Fan chat | Realtime, rate limit, AI moderation | 10 |
| AI features | Grounded commentary and answers, guardrails | 18 |
| Engineering | Contract tests, unit tests, docs, commits, UX | 15 |
| **Core total** | | **100** |
| Bonus | Any bonus feature, working live | **+30** |

Prioritize mandatory requirements and contract correctness before bonus features.

## 8. Submission and Walkthrough Requirements

### Deliverables

- Public GitHub repository.
- `README.md` in the repository.
- `ARCHITECTURE.md` in the repository.
- Public live link to the working solution.

### Walkthrough Questions

Be prepared to explain and demonstrate:

1. How a reconnecting fan gets missed balls.
2. How the system stops the AI from inventing statistics.
3. What breaks first at 100,000 concurrent fans.

## 9. Proposed Project Conventions (Not Organizer Requirements)

These are preliminary engineering decisions to guide implementation. Confirm and document final decisions in `ARCHITECTURE.md` and `docs/API.md`. Do not treat these as extra requirements imposed by the hackathon organizers.

### Demo Match and Cricket

- Use a simulated five-over, two-innings game that automatically starts another game when the previous one ends.
- Use a target delivery interval of 2.5 seconds, leaving headroom for the required maximum three-second interval.
- Keep the public match ID `demo` unchanged across game cycles. Distinguish games internally.
- Preserve the match-scoped sequence counter and ball history across game cycles and application restarts.
- Count wides and no-balls as deliveries but not legal balls. Include extras in team runs.
- Calculate overs from the number of legal balls; e.g. 20 legal balls = 3.2 overs, not 3.33.
- Calculate run rate as total runs × 6 / legal balls, handling zero legal balls explicitly.
- Document simplified cricket rules rather than claiming full laws-of-cricket coverage.

### Protocol and Realtime

- Expose a native WebSocket-compatible endpoint at exactly the specified path.
- Persist a ball before broadcasting it.
- Send missed ball events in increasing sequence order before live events.
- Handle new deliveries generated during replay without losing or duplicating events.
- Never reuse a delivery's sequence number for another delivery.
- Use separate event types for commentary, chat and leaderboard updates; these do not advance the client's ball sequence cursor.
- Do not silently truncate the required ball history endpoint. Separate optional snapshot or paginated endpoints may optimize normal frontend loading.

### Predictions

- Proposed over numbering: 1-based within an innings (over 1 is the first over). Confirm with any organizer-provided examples.
- Expose the currently eligible innings and over so clients do not guess which prediction target is open.
- Enforce prediction uniqueness within each game cycle, innings and over.
- Lock an over on its first delivery, including a wide or no-ball.
- Interpret "3 for the next one" as 3 points for an adjacent runs bucket, with 0 points for a non-adjacent incorrect bucket.
- Decide and document how predictions are settled when an innings ends before an over is completed; clarify with the organizers if possible.
- Prevent duplicate scoring and race conditions between prediction submission and over start.

### Security, AI and Testing

- Signup must not grant admin privileges. Admin authorization must be checked by the server.
- Enforce chat rate limits server-side; the proposed response for excess messages is HTTP 429.
- Do not persist or publish abusive messages to public chat.
- Keep commentary generation outside the critical ball-persistence and WebSocket delivery path.
- Use trusted stored match data for numerical AI answers; refuse unsupported questions.
- Never expose provider API keys, JWT signing secrets or database credentials to the client or commit them to Git.
- Test the exact contract against a running application, including 50 simultaneous WebSocket clients on the actual public URL.
- Report real benchmark results (completeness, ordering, latency and reconnect recovery). Do not fabricate results or claim untested capacity.
- Record any deviations and unresolved ambiguities in the project documentation.
