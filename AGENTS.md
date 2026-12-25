# Project: Krikbuzz Live

## Objective
Build a production-oriented simulated live cricket
match centre that satisfies the hackathon contract.

## Non-negotiable rules
- Read docs/SPEC.md before implementation.
- Never change the required API paths or response shapes.
- Implement /ws using the raw WebSocket protocol.
- PostgreSQL is the authoritative source of truth.
- Persist every ball before broadcasting it.
- Ball sequence numbers must increase across game cycles.
- AI must never delay ball delivery.
- Enforce authentication and authorization on the server.
- Calculate all cricket statistics deterministically.
- Do not expose passwords, secrets or API keys.
- Do not use mock data in production features.

## Development workflow
- Implement one phase at a time.
- Add tests for every critical behavior.
- Run lint, typecheck and relevant tests after changes.
- Avoid unrelated refactoring.
- Explain important architectural decisions.
- Update documentation when behavior changes.
- Report failing tests honestly.
- Do not commit or push changes without my instruction.
