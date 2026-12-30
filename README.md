# Internal Docs Q&A

Ask questions about company documents and get answers **grounded in those documents, with citations**. Built in TypeScript with retrieval-augmented generation (RAG), LLM function calling, per-team access control, rate limits, cost tracking and an answer-quality eval.

![Screenshot](docs/screenshot.png)

## Features

- **RAG pipeline**: documents are chunked with overlap, embedded in batches, and stored in **Postgres + pgvector** (HNSW index, cosine distance), or in memory for local demos.
- **Function calling (agent loop)**: the model calls `search_documents` and `get_document` tools, can refine its query, and must answer only from the returned passages with `[doc#chunk]` citations. Tool arguments are validated with Zod; citations the model invents are dropped.
- **Access control**: API keys carry a role (`admin` / `member`) and the teams they can read. Retrieval is filtered by team *before* ranking, so a user never gets context from documents they can't see. Other teams' documents return 404, not 403.
- **Cost and abuse control**: per-key token-bucket rate limit, per-key daily budget in USD, token usage and cost returned with every answer.
- **Observability**: structured JSON logs (pino) with latency, tokens, cost and citations; questions are logged with emails, phone and card numbers masked; `/metrics` shows p50/p95 latency, error count, tokens, spend and memory.
- **Safety**: retrieved text is treated as data (prompt-injection rule in the system prompt), "I couldn't find this" when nothing relevant passes the relevance threshold, timeouts on every model call (504 on timeout).
- **Provider-agnostic**: `openai` works with OpenAI or any OpenAI-compatible endpoint; `mock` runs fully offline (deterministic embeddings and a tool-calling stub) for demos, tests and CI.
- **Quality**: 22 unit and API tests (Vitest), an answer-quality eval with golden questions, GitHub Actions CI, multi-stage Docker build.

## Architecture

```mermaid
flowchart LR
  U[User / Web UI] -->|POST /api/ask + API key| API[Fastify API]
  API --> G{Auth · rate limit · daily budget}
  G --> A[Agent loop]
  A -->|chat + tools| LLM[(LLM provider)]
  LLM -->|tool call: search_documents| A
  A -->|embed query| LLM
  A -->|vector search filtered by team| VS[(pgvector / in-memory)]
  VS --> A
  A -->|answer + citations + usage| API
  API --> L[Logs + /metrics]
  ADM[Admin] -->|POST /api/documents| ING[Chunk → embed → store]
  ING --> VS
```

## Quick start

Requires Node.js 22+.

```bash
git clone https://github.com/thanh-lv/internal-docs-qa.git
cd internal-docs-qa
npm install
cp .env.example .env      # LLM_PROVIDER=mock works without an API key
npm run dev               # http://localhost:3000 (sample documents are loaded automatically)
```

Use a real model: set `LLM_PROVIDER=openai` and `OPENAI_API_KEY` in `.env`.

With Postgres + pgvector:

```bash
docker compose up -d db
# in .env: DATABASE_URL=postgres://qa:qa@localhost:5432/qa
npm run ingest -- ./docs-sample
npm run dev
```

Or everything in Docker: `docker compose up --build`.

## API

All `/api/*` calls need `x-api-key` (or `Authorization: Bearer <key>`).

| Method | Path | Who | Description |
| --- | --- | --- | --- |
| `POST` | `/api/ask` | any key | `{ "question": "..." }` → answer, citations, tool calls, tokens, cost |
| `GET` | `/api/documents` | any key | Documents the key can read |
| `GET` | `/api/documents/:id` | any key | One document (404 if not visible) |
| `POST` | `/api/documents` | admin | `{ "title", "team", "content", "id?" }` → chunk, embed, store |
| `DELETE` | `/api/documents/:id` | admin | Remove a document and its chunks |
| `GET` | `/metrics` | admin | Latency p50/p95, errors, tokens, cost, memory |
| `GET` | `/health` | public | Liveness |

```bash
curl -s localhost:3000/api/ask \
  -H 'x-api-key: dev-eng-key' -H 'content-type: application/json' \
  -d '{"question":"When should we roll back a production deploy?"}'
```

```jsonc
// example response; token counts and cost vary by model
{
  "answer": "If error rates rise above 2% or p95 latency doubles within 15 minutes of a deploy, roll back immediately ... [deployment-runbook#0]",
  "citations": [{ "citation": "deployment-runbook#0", "title": "Production deployment runbook", "score": 0.379, "excerpt": "..." }],
  "grounded": true,
  "toolCalls": [{ "name": "search_documents", "arguments": { "query": "When should we roll back a production deploy?" } }],
  "usage": { "chat": { "promptTokens": 512, "completionTokens": 48 }, "embedding": { "promptTokens": 12, "completionTokens": 0 } },
  "costUsd": 0.000282
}
```

The same question with the HR key (`dev-hr-key`) answers *"I couldn't find this in the documents you have access to."*, because the runbook belongs to the engineering team.

## Testing and evaluation

```bash
npm test          # unit + API tests: auth, team isolation, rate limit, budget, timeouts, invented citations
npm run eval      # golden questions: right document cited, refusal when the answer isn't there
npm run typecheck
```

`scripts/eval-cases.json` holds the golden questions. With `LLM_PROVIDER=openai` the same eval measures the real model.

## Project structure

```
src/
  app.ts            Fastify routes, auth, rate limit, budget, error handling
  qa.ts             Agent loop with function calling, citation checks
  ingest.ts         Chunk → embed (batched) → store
  chunker.ts        Paragraph/sentence chunking with overlap
  providers/        LlmProvider interface, OpenAI-compatible and offline mock
  store/            VectorStore interface, pgvector and in-memory
  usage.ts          Token pricing, per-key daily spend, latency percentiles
  rateLimit.ts      Token bucket per API key
  privacy.ts        Mask personal data in logs
scripts/            Folder ingest, answer-quality eval
test/               Vitest unit and API tests
docs-sample/        Sample internal documents (fictional company)
```

## Design notes

- **Filter before ranking.** Team filtering happens inside the vector query, not after it, so restricted text never reaches the prompt.
- **Small provider interface.** `embed()` and `chat()` are all the app needs, which keeps vendors swappable and makes the offline mock possible.
- **Budgets are per key per day.** Spend is computed from reported token usage and a price table (`src/usage.ts`); update prices when vendors change them.
- **Limits of this version.** Rate limits and spend live in memory (one instance); use Redis for several instances. Only Markdown and plain text are ingested; PDF and DOCX loaders, hybrid search (BM25 + vectors) and re-ranking are natural next steps.

## License

MIT
