# GhostTrace API

The base path is `/api/v1`. Browser routes authenticate with the HTTP-only session cookie. Success responses use `{ "success": true, "data": ... }` and errors use `{ "success": false, "error": "..." }`. Report downloads use the requested file format directly.

| Method | Path | Operation |
| --- | --- | --- |
| GET | `/health` | Check database availability and selected analysis mode |
| POST | `/auth/register` | Create an account with name, email, password |
| POST | `/auth/login` | Start a session with email and password |
| POST | `/auth/demo` | Open a private synthetic workspace |
| POST | `/auth/logout` | Clear the cookie |
| GET, PATCH | `/auth/me` | Read or edit the account profile |
| GET, POST | `/projects` | List or create owned projects |
| GET, PATCH | `/projects/:id` | Read or modify workspace name, description, detectionConfig |
| GET, POST | `/projects/:id/services` | List or register services |
| GET, PATCH | `/services/:id` | View or modify a service |
| POST | `/projects/:id/dependencies` | Add a sourceServiceId and targetServiceId relationship |
| DELETE | `/projects/:id/dependencies/:edgeId` | Remove a dependency |
| GET | `/projects/:id/graph` | Read graph and potentially affected services |
| GET | `/projects/:id/metrics` | Activity and KPIs for minutes=15, 60, 360, or 1440 |
| POST | `/events/ingest` | Store validated application telemetry using X-API-Key |
| GET | `/projects/:id/events` | Query with serviceId, level, from, to, q, page, limit |
| GET | `/events/:id` | View event details |
| GET | `/projects/:id/incidents` | List incidents |
| GET | `/incidents/:id` | Incident record, graph, events, and saved analysis |
| GET | `/incidents/:id/events` | Ordered associated events |
| PATCH | `/incidents/:id/status` | Set status, investigationNotes, resolutionNotes |
| POST | `/incidents/:id/analyze` | Generate or reuse an incident analysis |
| GET | `/incidents/:id/analysis` | Retrieve the saved analysis |
| GET | `/incidents/:id/replay` | Ordered evidence and baseline service health |
| GET | `/incidents/:id/report?format=md` | Download Markdown or use format=json for JSON |
| GET, POST | `/projects/:id/keys` | List keys or generate a key using label |
| DELETE | `/keys/:id` | Revoke an ingestion key |
| POST | `/projects/:id/demo/run` | Start normal, database, latency, auth, external, or recovery |
| POST | `/projects/:id/demo/reset` | Restore original synthetic service setup |

## Ingest an event

Register a service and generate a key in **Settings**. Set `GHOSTTRACE_SERVICE_ID` and `GHOSTTRACE_INGESTION_KEY` in your shell before running the example. Keep the same `eventKey` when retrying the same event.

```sh
curl -X POST http://127.0.0.1:4173/api/v1/events/ingest \
  -H "X-API-Key: $GHOSTTRACE_INGESTION_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"eventKey\": \"local-demo-001\",
    \"serviceId\": \"$GHOSTTRACE_SERVICE_ID\",
    \"level\": \"INFO\",
    \"eventType\": \"REQUEST_COMPLETE\",
    \"message\": \"Order history request completed\",
    \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",
    \"statusCode\": 200,
    \"responseTimeMs\": 94
  }"
```

New events return 201. Idempotent retries return 200 with `duplicate: true` and the stored ID. Log levels are `INFO`, `WARN`, `ERROR`, and `FATAL`. Incident severities are `INFO`, `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL`.

## Live events

Connect Socket.io on the same origin using the authenticated browser session. Emit `project:subscribe` with the project UUID and check the acknowledgement. The server emits `event:new`, `service:updated`, `incident:created`, `incident:updated`, `analysis:completed`, `project:updated`, and `demo:finished` to authorized members of that project room. On reconnect, subscribe again and fetch current data over REST.
