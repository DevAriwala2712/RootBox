# Original Rootbox semester plan

This document records the initial semester scope and proposed architecture. See the [current architecture](ARCHITECTURE.md), [deployment guide](HOSTED_DEPLOYMENT.md), and [evaluation evidence](submission/README.md) for the delivered system. The [product roadmap](ROADMAP.md) covers additional development.

**Goal:** Turn the existing frontend into a deployed, persistent file ingestion system and demonstrate burst absorption, elasticity, and recovery with measured results.

**Target:** Complete semester project with a flexible deadline. Suggested duration: six weeks for three people, adjusted at milestone boundaries. This is a planning estimate, not a delivery commitment.

**Confirmed decisions:** Complete semester scope with a flexible deadline; PostgreSQL for metadata and full-text search; no NoSQL requirement. Keep React + Vite and the existing visual design. AWS is the proposed cloud platform, following the original brief. The original proposal's August–November schedule is replaced by the milestones below.

## Starting point and scope

The frontend has Upload, Results, Dashboard, Terms, and Privacy views; a timer-driven mock; filters; file details; retries; and twelve passing behavior tests. It has no server, durable file storage, authentication, real workers, or AWS infrastructure. Browser file selection and mobile layout still need manual validation.

The completed project must support persistent multi-file uploads, detected file types, rule-based tags, previews, indexed text search, duplicate detection, authenticated workspace access, live status, worker autoscaling, retry and dead-letter handling, deployment instructions, experiments, a report, and a presentation. OCR, ML classification, semantic search, and additional cloud providers are stretch work.

## Architecture and choices

```mermaid
flowchart LR
  UI[React frontend] --> API[FastAPI service]
  UI -->|Presigned upload| S3[S3 raw files]
  S3 -->|Object created event| Q[SQS queue]
  Q --> W[ECS Fargate workers]
  Q -->|Repeated failures| DLQ[Dead letter queue]
  W --> DB[(PostgreSQL)]
  W --> P[S3 previews]
  API --> DB
  UI -->|Poll status and metrics| API
  W --> M[CloudWatch]
  M --> SCALE[ECS autoscaling]
  SCALE --> W
```

Use one AWS region. Host the static frontend on S3 behind CloudFront. Run a small FastAPI service and a separate worker service on ECS Fargate; route HTTPS API traffic through an application load balancer. Put RDS PostgreSQL in private subnets. Use Cognito for login, task IAM roles for service access, Secrets Manager for database secrets, and Terraform for infrastructure. Start with one API task and worker capacity between one and eight tasks. Estimate the cost of the full topology before provisioning, including networking, load balancer, database, storage, and monitoring.

**Why PostgreSQL:** One database can store job metadata, tags, relationships, and indexed document text. Use `tsvector`, a GIN index, and server-side search rather than downloading all records into the browser. PostgreSQL provides indexed full-text matching and relevance ranking. [PostgreSQL full-text search](https://www.postgresql.org/docs/current/textsearch-intro.html)

**Alternatives considered:** DynamoDB plus a separate search index adds another data system without a grading requirement. Lambda workers reduce container management, but the chosen ECS worker pool makes worker count, lifecycle, and task termination directly observable for the elasticity demonstration. A local Docker setup remains useful for development; it does not satisfy the cloud deployment milestone.

## Data flow and contracts

1. The authenticated client requests an upload session. The API creates a file row before returning a short-lived S3 presigned URL with a unique object key. S3 supports direct uploads through presigned URLs without giving clients AWS credentials. [S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
2. The browser uploads the bytes directly to S3 with bounded concurrency and reports per-file upload errors separately from processing failures. The API verifies upload completion against S3. Initial UI state includes uploading; processing states remain queued, processing, done, and failed.
3. An S3 object-created event is the single automatic queue producer. The upload completion endpoint does not also enqueue the same object. Status updates must never move a processing or completed file backwards to queued.
4. A worker claims a job, downloads the object, detects its actual type, hashes its bytes, extracts supported content, generates previews, applies tags, and commits results. It acknowledges the queue message only after the durable result is committed.
5. The frontend polls status every two seconds initially. Results use server-side filters, sorting, and cursor pagination. Dashboard payloads carry observation timestamps and a freshness indicator. Cloud metrics retain their actual collection resolution.

Initial API surface:

| Endpoint | Purpose |
| --- | --- |
| `POST /v1/uploads` | Create a batch and return per-file upload sessions |
| `POST /v1/uploads/{id}/complete` | Verify a stored object and reconcile upload state |
| `GET /v1/files` | Search, filter, sort, and paginate workspace files |
| `GET /v1/files/{id}` | Read metadata, preview information, and failure details |
| `POST /v1/files/{id}/retry` | Request a new processing attempt for a failed file |
| `GET /v1/pipeline/metrics` | Return queue, worker, throughput, and wait metrics |
| `GET /v1/pipeline/events` | Return recent events using a cursor |

Keep the existing observable frontend store, but have it receive API responses rather than synthesize results. Use a configuration flag to select mock or AWS mode. The browser burst button remains available in mock mode; real experiments use an authenticated load-test script. Pause and scaling controls become operator-only and describe queue intake and in-flight work accurately.

Core database entities: workspaces, users and memberships, upload batches, files, processing attempts, file tags, blob references, and metric samples. File records carry workspace/user identity, detected MIME type, object key/version, size, hash, status, timestamps, extracted text/search vector, preview keys, and structured failure information. Keep originals and image/PDF previews in S3 rather than database binary columns.

## Milestones and acceptance gates

### 1. Establish the backend contract and durable upload path

**Suggested week 1.** Keep the frontend source at the project root; add `backend/`, `infra/`, `scripts/`, and `docs/`. Define request/response schemas, migrations, configuration, and a Docker-based local PostgreSQL environment. Build authenticated upload session creation, direct S3 upload, object verification, and paginated file listing. Integrate the real API adapter without redesigning the screens.

**Acceptance:** Upload a real file, refresh the page, sign in again, and still see the persisted record and object. Interrupted and oversized uploads have actionable errors. An incomplete upload never appears as a successfully processed file. Test the existing file picker, drag-and-drop, and narrow-screen behavior manually.

### 2. Process one file end to end, then support mixed batches

**Suggested week 2.** Connect S3 events to SQS and run one worker. Implement type detection, text extraction for TXT/MD/CSV/JSON and text-based PDF/DOCX, image metadata/thumbnails, and rule-based classification. Unsupported formats remain stored and explicitly report metadata-only processing. Scanned PDFs are identified as needing OCR. Keep configurable size, extraction-time, and preview limits; do not execute uploaded files.

**Acceptance:** A mixed batch moves through visible states and produces real tags and previews. Invalid, empty, encrypted, and corrupt files follow documented outcomes without stopping the batch. Unit tests cover extractors and classification; integration tests cover S3 event to durable database result.

### 3. Add durable search and duplicate handling

**Suggested week 3.** Index file names, tags, and extracted text in PostgreSQL. Implement combined search/type/tag filtering, stable sorting, cursor pagination, details, and original-file download authorization. Debounce search and cancel obsolete requests so older responses cannot overwrite newer queries.

Compute SHA-256 from the actual file bytes. Detect duplicates across users within a shared workspace; preserve each user's file record and permissions. Implement a canonical blob reference with a transactional uniqueness rule before claiming storage savings. Delete redundant raw objects only after the canonical object and references are durable. Keep deduplication scoped to the workspace in this version.

**Acceptance:** A term present only inside a PDF/DOCX is searchable after reload. Filters work together across multiple result pages. Duplicate files have separate visible records, correct references, and measured physical storage savings. Concurrent identical uploads do not create broken references. One workspace cannot read another workspace's files.

### 4. Make processing recoverable

**Suggested week 4.** Add bounded retries, visibility-timeout heartbeats, structured errors, a dead-letter queue, manual retry, idempotent writes, and worker shutdown handling. Use a processing lease and attempt identity so duplicate deliveries or stale workers cannot overwrite a newer result. Delete queue messages after successful commit; recovery must also work if a worker dies after commit but before acknowledgment.

SQS standard delivery can repeat messages, so processing must be idempotent. Configure visibility timeouts and a DLQ for persistent failures. [SQS at-least-once delivery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html), [visibility timeouts](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html), [dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)

**Acceptance:** Kill a worker during extraction and another worker completes the same logical job. Replay a queue message and retain one durable result. A deliberately corrupt file stops retrying and appears in the DLQ and UI with an explanation. Test a database outage, acknowledgment failure, duplicate delivery, expired lease, and a concurrent retry.

### 5. Deploy autoscaling and real monitoring

**Suggested week 5.** Deploy versioned infrastructure and container images. Publish queue wait and completion metrics, worker busy heartbeats, structured job logs, dashboard data, and alarms. Add ECS target tracking using backlog per running worker, with an initial range of one to eight tasks; tune the target from measured processing duration and desired queue delay. Protect busy tasks during scale-in and use conservative scale-in cooldowns. [ECS queue-based scaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-autoscaling-queue.html)

Display queued files, desired/running/busy workers, completions in the last 60 seconds, average queue wait, and p95 queue wait. Use the SQS enqueue timestamp and attempt start time for queue wait. Include sample timestamps; frontend polling every two seconds does not imply CloudWatch produces new metrics at that rate. ECS service metrics normally arrive at one-minute intervals. [ECS service autoscaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html)

**Acceptance:** A sufficiently sustained real backlog causes worker capacity to increase and later decrease. The dashboard matches logged observations. Infrastructure can be recreated from code. Configure budget notifications, explicit worker limits, log retention, storage lifecycle rules, and a teardown procedure; an alert alone does not cap spending.

Before sharing the deployed service, replace the browser-only demo statements in Terms and Privacy with accurate descriptions of AWS storage, processing, access, retention, and deletion. Keep the local simulation explicitly labeled when it is available as a separate mode.

### 6. Run experiments and prepare submission

**Suggested week 6.** Test a 300-file burst and a separate concurrent-user upload workload; report file count and client concurrency independently. Build a reproducible corpus and load-test script. Run the same workload with one fixed worker and with autoscaling, at least three repetitions per condition. Separate a 300-file batch test from a 300-concurrent-client test. Record upload duration, API latency excluding byte transfer, queue wait, throughput, batch completion time, worker count, failure/retry count, and estimated resource usage.

Select a representative workload long enough for AWS scaling and container startup to be observable. Report that delay as part of the result; do not substitute the mock animation or present artificial sleeps as processing performance. Reset corpus/cache/dedup state consistently between comparisons and report initial worker capacity.

**Acceptance:** Produce raw CSV/JSON measurements, comparative graphs, a documented worker-kill demonstration, an architecture diagram, deployment/run instructions, a report of at most five pages, and a final presentation. Rehearse a short walkthrough: upload, inspect classifications, search an internal text term, run a burst, compare measurements, and recover from a worker failure. Keep a recorded demonstration in case the evaluation network is unavailable.

## Team ownership

| Owner | Primary responsibility | Shared integration obligation |
| --- | --- | --- |
| A | S3, SQS/DLQ, ECS, Terraform, IAM, deployment, scaling | Keep a deployable pipeline and document configuration |
| B | Worker extraction, tagging, hashing, PostgreSQL schema/search, recovery | Maintain representative fixtures and failure tests |
| C | API adapter integration, upload UX, search UI, dashboard, experiment scripts | Own API contract examples, measurements, report, and demo flow |

Agree on API and event schemas together before splitting work. Merge and run an end-to-end check at least twice per week. Everyone participates in cloud integration, experiments, and report review.

## Completion criteria

The project is ready when real uploads and results survive reloads, supported document contents are searchable, permissions isolate workspaces, retry/recovery survives duplicate messages and worker termination, AWS workers visibly scale on measured backlog, and the fixed-worker comparison can be reproduced from committed scripts. All required tests and the frontend build must pass, and the report and demonstration must use real measurements.

The original implementation started with milestone 1, covering backend schemas, migrations, authenticated upload sessions, and a persisted S3 upload visible through the frontend.
