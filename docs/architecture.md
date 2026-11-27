# Architecture

```mermaid
flowchart LR
  A[Instrumented application] -->|REST plus ingestion key| B[Express]
  D[Synthetic scenario] --> C[Event pipeline]
  B --> C
  C -->|Validate, redact, classify, link| P[(PostgreSQL)]
  C -->|Publish after commit| S[Socket.io]
  P -->|Prisma queries| B
  B <-->|Structured JSON| O[Optional local Ollama]
  S --> W[React workspace]
  W <-->|Same-origin REST| B
```

## Storage and ownership

The nine Prisma models are User, Project, Service, ServiceDependency, LogEvent, Incident, IncidentEvent, AIAnalysis, and ApiKey. Composite foreign keys enforce workspace membership on service edges, events, incident sources, and incident evidence. UTC timestamps and stable timestamp, reception time, and ID ordering preserve replay order across retries.

## Processing

Ingestion validates incoming data, redacts common secrets, locks the project row, inserts the event once, classifies severity, and updates service health. PostgreSQL enforces idempotency and one unresolved incident per fingerprint. A fingerprint includes the workspace, service, and event type. Repeated events qualify when they fit inside the configured window. Mixed error types on the same service can qualify as a repeated-errors incident. A fatal or explicit failed health check qualifies immediately. Trace links attach related downstream effects and earlier events. Potential impact follows reverse dependency edges and terminates even for cycles.

The app publishes only committed records. When the dashboard reconnects, it refreshes through REST. Replay reads stored event timestamps and service health snapshots. It has no application-service connection.

## Analysis

Analysis runs on demand. The backend prepares a bounded incident context, sends it to the configured local model, and validates its JSON shape, event references, and service names. A labeled rules provider handles unavailable or invalid model output. The browser renders the result as text.
