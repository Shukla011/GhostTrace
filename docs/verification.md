# Verification

The production frontend build, Prisma schema, PostgreSQL migration, and 12 automated tests passed. The suite exercises authentication, workspace isolation, ingestion validation, concurrent deduplication, grouped incidents, dependency cycles, AI evidence validation, fallback, replay, and report generation.

The browser walkthrough ran a database failure on five synthetic services, received committed events over Socket.io, displayed potentially affected services, generated a local Qwen 2.5 analysis, replayed all 11 recorded failure events, restored service health, saved a resolution, and downloaded the Markdown report. The dashboard had no horizontal page overflow at a 390 px viewport.

## Local measurements

One run on an Apple M2 used a loopback PostgreSQL 18 instance and five concurrently connected demo sessions. A single workspace ingested four batches of ten synthetic events, spaced one second apart. The five sessions each requested dashboard metrics once per batch.

| Measurement | Samples | Observed p95 |
| --- | ---: | ---: |
| Ingestion HTTP round trip | 40 | 56 ms |
| Event submission to Socket.io delivery | 40 | 55 ms |
| Dashboard metrics HTTP round trip | 20 | 42 ms |

These measurements describe the local sample. Socket delivery latency measures receipt by the Socket.io client. It omits browser rendering time.

Docker Compose configuration validated. The container build installed dependencies, generated Prisma, and compiled the frontend. Docker Desktop hit a storage I/O error while exporting the image as available disk space ran low, so container runtime verification remains pending. The native PostgreSQL launch and the optional local-AI launch both passed.

[Demo walkthrough](ghosttrace-demo.mp4) · [Dashboard screenshot](screenshots/dashboard.jpg) · [Local AI screenshot](screenshots/incident-analysis.jpg)
