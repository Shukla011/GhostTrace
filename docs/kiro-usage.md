# Specification-driven development

The supplied GhostTrace specification guided the implementation. Codex implemented and tested this repository. The files under `.kiro/` give Kiro the context to continue the project.

Read the steering files, then open the feature specs in this order:

1. Project foundation
2. Event ingestion
3. Incident detection
4. Real-time dashboard
5. Service dependency map
6. AI analysis
7. Incident replay
8. Reporting

Run `npm run local -- --test` after backend changes and `npm run build` after frontend changes. The Kiro IDE hook runs domain tests after an agent saves a backend file and validates the Prisma schema when it changes. The same commands are available directly through npm. [Kiro hooks reference](https://kiro.dev/docs/hooks/)
