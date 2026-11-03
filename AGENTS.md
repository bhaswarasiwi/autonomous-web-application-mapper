# AGENTS.md
Project: AppMap (web application mapper). Full spec: docs/SPEC.md — read Sections 0–4, 7, 8, 13 before coding.
Rules:
- Work one milestone at a time (SPEC §13); stop after acceptance criteria pass and update docs/PROGRESS.md.
- Do not implement anything in SPEC §14.
- Never store or log secrets (SPEC §10). Never click destructive elements when blocked_destructive=1.
- No fixed sleeps; use waitForStable. Add unit tests with every module.
- Before finishing: npm run typecheck && npm run lint && npm test.
- Ambiguity: use SPEC §15 defaults and log the decision in docs/DECISIONS.md.
