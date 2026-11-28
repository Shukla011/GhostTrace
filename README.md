# GhostTrace

**AI-powered incident intelligence and application observability.**

Every failure leaves a trace. GhostTrace helps you find it.

GhostTrace ingests structured application events, detects recurring failures, and captures evidence for incident investigation. It includes a real-time dashboard, live event explorer, service dependency map, incident replay, and Markdown and JSON reports.

## Hosted test build

[Open the interactive GhostTrace demo](https://shukla011.github.io/GhostTrace/). No account or test credentials are needed. Select **Launch demo workspace**, then run **Database timeout** from the simulator.

The hosted build runs synthetic scenarios in the browser. You can filter events, inspect dependencies, generate a rule-based incident summary, replay an incident, and download reports. The workspace is stored in the current browser tab. The full ingestion API, PostgreSQL persistence, Socket.io delivery, and Ollama analysis are available in the local build below.

Build the static demo with `npm run build:demo`. Output is written to `dist-hosted/`.

## Run locally for ₹0

Install [Node.js](https://nodejs.org/) 22.12+ and [PostgreSQL](https://www.postgresql.org/download/) with its command-line tools on your PATH. The local launcher creates a PostgreSQL cluster inside the project, generates a local password and session secret, applies the migration, and serves the React build with Express.

```sh
npm ci
npm run local
```

Open [GhostTrace at localhost](http://127.0.0.1:4173). The first install downloads open-source dependencies. Day-to-day use requires no cloud account, credit card, or API key for AI. The local data directory is `.ghosttrace/`. Set `PORT` or `GHOSTTRACE_DB_PORT` to override the defaults of 4173 and 5447. Set `GHOSTTRACE_PG_BIN` to your PostgreSQL binary directory if `pg_config` points to a different installation. Stop with Ctrl+C.

### Docker Compose

With a local Docker-compatible engine and Compose, run:

```sh
cp .env.example .env
openssl rand -hex 32
```

Set `JWT_SECRET` in `.env` to the generated value and run:

```sh
docker compose up --build
```

The app is published to loopback at [port 4173](http://127.0.0.1:4173). PostgreSQL runs on the Compose network with a persistent volume. Use a unique alphanumeric `POSTGRES_PASSWORD` for a fresh Compose installation. The native PostgreSQL route above also works without a container engine.

### Use an existing PostgreSQL instance

Copy `.env.example` to `.env`, set `DATABASE_URL` to a database you control, and set `JWT_SECRET` to a random value of at least 32 characters. Run `npm run db:migrate`, `npm run build`, and `npm start`. For Vite hot reload, set `DEV_ORIGIN=http://127.0.0.1:5173` and run `npm run dev` and `npm run ui` in separate terminals. Set `VITE_REPOSITORY_URL` before building to display your GitHub repository link.

## Demo workflow

1. Select **Launch demo workspace**. Confirm that the five storefront services are healthy.
2. Select **Launch simulator → Database timeout → Run scenario**. Watch events arrive and an incident appear.
3. Open **Service map** and select the database node. Follow the highlighted paths to the dependent services.
4. Open the incident and select **Analyze with AI**. Open the evidence links to inspect the original events.
5. Select **Replay incident**. Play, pause, step through events, or change playback speed.
6. Return to **Overview**, launch **Service recovery**, and verify that all five services are healthy.
7. Open the incident, choose **Resolved**, add resolution notes, save, and download the Markdown or JSON report.

See the [31-second demo walkthrough](docs/ghosttrace-demo.mp4) and [desktop dashboard capture](docs/screenshots/dashboard.jpg).

Other scenarios generate normal traffic, elevated API latency, authentication outages, and an unavailable external delivery API. The external delivery API is registered as a sixth logical service only when that scenario is run. All simulator activity is synthetic and goes through the regular ingestion and incident processing pipeline.

## Optional local AI

GhostTrace works on first launch with a labeled rule-based summary. To run the app and local model together, install [Ollama](https://ollama.com/download) and run `npm run local -- --ai`. This starts a local-only Ollama runner on port 11435 and downloads the default Qwen 2.5 model (986 MB) on first use. The runner reuses a bundled copy under `.ghosttrace/ollama/` when present.

To use your own Ollama instance, first download a local model with structured output support:

```sh
ollama pull qwen2.5:1.5b
```

Set `OLLAMA_MODEL=qwen2.5:1.5b` in `.env` and start the app with Ollama running. For Compose, set `OLLAMA_URL=http://host.docker.internal:11434` and ensure the container can reach that local runner. Ollama may take longer on the first request while the model loads. GhostTrace validates model responses and their evidence IDs before saving, and falls back to rules if the local model fails. Evidence is capped at 50 retained events.

## Development and reference

- API endpoints and an ingestion example are in [docs/api.md](docs/api.md).
- Runtime architecture and data flow are in [docs/architecture.md](docs/architecture.md).
- Test results and local measurements are in [docs/verification.md](docs/verification.md).
- Feature specs and the actual development workflow are documented in [docs/kiro-usage.md](docs/kiro-usage.md).
- Run `npm test` for pure domain tests. Run `npm run local -- --test` for the full suite using a dedicated local test database. You can also set `GHOSTTRACE_TEST_DATABASE_URL` in `.env.test` to a migrated test database.

## Security and limits

GhostTrace defaults to loopback. It uses HTTP-only JWT cookies, bcrypt password hashing, hashed ingestion keys, workspace ownership checks, origin checks, payload limits, rate limits, and redaction of common sensitive log fields. Configure HTTPS and `SECURE_COOKIES=true` if you operate it behind a reverse proxy. Retention defaults to seven days and can be changed through `RETENTION_DAYS`. Use synthetic data for demonstrations. Reports and analyses describe hypotheses that require verification.

The implementation targets a single backend instance. Multiple replicas would require shared Socket.io distribution, shared rate limits, and coordination for simulator jobs.

MIT. See [LICENSE](LICENSE).
