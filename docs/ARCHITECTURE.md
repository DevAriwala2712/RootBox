# Rootbox system architecture

Rootbox decouples upload from classification and ZIP export. The browser writes file bytes directly to Amazon S3. FastAPI authorizes reads and stores upload sessions, Organizer reviews, and export jobs in PostgreSQL. Workers process ingestion notifications from Amazon SQS and claim ZIP export jobs from PostgreSQL. The hosted deployment uses AWS Mumbai (`ap-south-1`).

## Hosted topology

```mermaid
flowchart LR
    Browser["Browser"]
    Amplify["Amplify Hosting<br/>React and Vite"]
    Cognito["Cognito user pool<br/>Authorization Code + PKCE"]
    Gateway["HTTPS API Gateway"]
    S3["Private S3 bucket<br/>raw/, previews/, and exports/"]
    SQS["SQS standard ingest queue"]
    DLQ["SQS dead-letter queue"]
    ECR["Private ECR repository"]
    Secret["Secrets Manager"]
    Metrics["CloudWatch and Container Insights"]
    Scaling["Application Auto Scaling"]
    subgraph VPC["AWS VPC"]
        Link["API Gateway VPC link"]
        ALB["Internal Application Load Balancer"]
        API["ECS Fargate FastAPI service"]
        Worker["ECS Fargate worker service"]
        PG["Private RDS PostgreSQL"]
        Link --> ALB --> API
        API -->|"Files, reviews, export snapshots"| PG
        Worker <-->|"Processing state and export jobs"| PG
    end
    Browser --> Amplify
    Browser <-->|"Sign-in and token exchange"| Cognito
    Browser -->|"Bearer access token"| Gateway --> Link
    Browser -->|"Presigned PUT and GET"| S3
    API -->|"Presign and check object metadata"| S3
    S3 -->|"ObjectCreated:Put for raw/"| SQS -->|"Long poll"| Worker
    SQS -->|"After five receives without deletion"| DLQ
    Worker <-->|"Read originals, write previews and ZIPs, reclaim duplicates"| S3
    ECR --> API
    ECR --> Worker
    Secret --> API
    Secret --> Worker
    SQS --> Metrics
    API --> Metrics
    Worker --> Metrics
    Metrics --> Scaling --> Worker
```

| Component | Responsibility and boundary |
| --- | --- |
| Amplify | Serves the compiled SPA over HTTPS. The Vite build receives the public API origin, Cognito domain and app client ID. |
| Cognito | Managed login for administrator-created users. The SPA checks OAuth state and exchanges the code with its PKCE verifier. FastAPI validates the issuer, signature, expiry, client ID and access-token type. |
| API Gateway, VPC link and ALB | The public HTTPS API forwards through a VPC link to an internal ALB. Security groups restrict the ALB to the link and the API port to the ALB. |
| ECS and ECR | Separate Linux x86-64 API and worker services use the same versioned image. Each configured task has 256 CPU units and 1 GiB of memory. The tasks use public IPv4 for outbound HTTPS. Security groups restrict inbound traffic. |
| RDS | Private, encrypted PostgreSQL 16. The task security group can reach port 5432. The connection string lives in Secrets Manager and requires TLS. |
| S3 and SQS | Public S3 access is blocked. A scoped queue policy allows the bucket to send events. Ingestion notifications cover only raw-object uploads. |
| CloudWatch and Application Auto Scaling | CloudWatch collects API and worker logs and observes queue and task metrics. Scaling adjusts worker desired count between 1 and 8, targeting 20 visible messages per running task. |

See [hosted deployment](HOSTED_DEPLOYMENT.md) for provisioning, image publishing, frontend build variables, and benchmark commands. See [the architecture PDF](submission/02-System-architecture.pdf) for the evaluation diagram.

## Upload, processing and search

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant P as PostgreSQL
    participant S as Private S3
    participant Q as SQS
    participant W as Fargate worker
    B->>A: POST /v1/uploads
    A->>P: Create owner-scoped batch and file rows
    A-->>B: Presigned PUT URLs and required headers
    B->>S: PUT original bytes
    S-->>Q: ObjectCreated notification
    par Browser confirms the transfer
        B->>A: POST /v1/uploads/{id}/complete
        A->>S: Check stored size
        A->>P: Confirm upload idempotently
    and Worker claims and processes the file
        W->>Q: Receive message
        W->>P: Claim attempt with a lease
        W->>S: Download and hash, optionally write preview
        W->>P: Commit tags, extracted text and status
        W->>Q: Acknowledge committed work
    end
    B->>A: Poll file status or query /v1/library
    A->>P: Search and filter results by owner
    A-->>B: Status, metadata and authorized links
```

An upload may enter processing before the browser confirms it. The worker verifies the object and claims its existing file record, so confirmation requests can fail while the object still reaches the processing pipeline. Upload URLs expire after five minutes and bind the declared length and conditional-write header. The API accepts up to 300 files per batch and up to 100 MB per file. Extraction handles supported inputs up to 25 MB and reports larger files as metadata only.

## Organizer review and ZIP export

The API advertises the Organizer capability only to the configured hosted preview account. Organizer routes require that capability and scope batch, file, and export lookups to the signed-in owner. The workspace sidebar links to the batch list. A side-by-side, IDE-style viewer combines file status, tags, available thumbnails, and extracted text.

Folder suggestions use rules over the file name and extracted text. The reviewer chooses ZIP destinations and inclusion, manually assigns checklist items, and saves the review. PostgreSQL stores these decisions per batch with a revision counter. A competing update returns a conflict so a stale draft cannot overwrite a newer review. An item is complete when its assigned file has finished processing and is selected for export.

A confirmed rename updates the logical filename. Editing a processed TXT, Markdown, CSV, or JSON file up to 100 KB submits UTF-8 bytes through the ingestion flow as a new file linked to its parent. Confirmed deletion hides a file from active listings and clears its selection and checklist assignments. Confirmed restore returns the file to the batch for review.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant P as PostgreSQL
    participant W as Fargate worker
    participant S as Private S3
    B->>A: Save folder, inclusion, and checklist decisions
    A->>P: Persist review and advance its revision
    A-->>B: Saved review and revision
    B->>A: Request ZIP for that review revision
    A->>P: Check revision and save snapshot of source keys and ZIP paths
    A-->>B: 202 Accepted with queued export
    W->>P: Claim export with lease
    W->>S: Read originals and write ZIP under exports/
    W->>P: Record ready or failed status
    B->>A: Poll status and request ready export
    A-->>B: Short-lived signed GET URL after owner check
    B->>S: Download ZIP
```

Export requests can include up to 100 MB of processed files. Missing required checklist items require explicit confirmation to proceed. Each snapshot records source keys, sizes, expected hashes, and archive paths so later review changes do not change a queued ZIP. The worker checks source integrity and uses safe, distinct archive paths. The API hides exports 24 hours after creation. Download URLs last two minutes, and an S3 lifecycle rule expires export objects after two days.

## Data and API contracts

| State or table | Role |
| --- | --- |
| `upload_batches`, `files` | Owner-scoped batches with saved review and revision, and file records with object keys, processing results, removal timestamps, and revision lineage. |
| `content_blobs` | Canonical object by owner and SHA-256. Distinct logical files keep separate names and records. |
| `duplicate_cleanup` | Deferred cleanup eligibility and reclamation status. |
| `retry_outbox`, `worker_heartbeats` | Durable manual retry publication and recent worker liveness. |
| `batch_exports` | Owner-scoped export snapshots, worker leases, status, output keys, and expiry. |

| Route | Contract |
| --- | --- |
| `GET /healthz` | Service liveness. |
| `POST /v1/uploads` | Creates a batch and signs accepted uploads. |
| `POST /v1/uploads/{id}/complete` | Confirms that the expected object exists without regressing processing state. |
| `GET /v1/files`, `GET /v1/files/{id}` | Lists uploads and displays an owner-authorized file record or preview. |
| `GET /v1/files/{id}/download` | Signs an owner-authorized GET for a completed file’s canonical original. |
| `POST /v1/files/{id}/retry` | Queues an eligible failed file for retry through PostgreSQL and SQS. |
| `GET /v1/library` | Full-text search over file name, type, tags and extracted text, with filters and cursor pagination. |
| `GET /v1/pipeline/metrics` | Owner-scoped queue and completion metrics with the recent cluster worker count. |
| `GET /v1/batches`, `GET /v1/batches/{id}/organizer` | Lists the owner’s batches and reads a batch’s review, file suggestions, and removed files. |
| `PUT /v1/batches/{id}/organizer/review` | Saves folder, inclusion, and checklist decisions with a revision check. |
| `GET /v1/batches/{id}/organizer/files/{file_id}/text` | Reads eligible UTF-8 source text. |
| `POST /v1/batches/{id}/organizer/files/{file_id}/{action}` | Supports `rename`, `revisions`, `delete`, and `restore`. Creating a revision returns upload information for a new file. |
| `POST /v1/batches/{id}/exports`, `GET /v1/batches/{id}/exports` | Queues a ZIP snapshot or lists unexpired exports for the owner and batch. |
| `GET /v1/batches/{id}/exports/{export_id}` | Reads export status and issues a signed download URL for a ready, unexpired archive. |

PostgreSQL uses a GIN-backed full-text search expression. For an ordinary query, each keyword can match a case-insensitive substring, such as `sleep` in `sleeper`. Keywords can appear in any order or across different searchable fields. Results show a short excerpt around a matching keyword in the extracted text. The original search expression remains available for quoted phrases, OR, and exclusions. Download and preview URLs are issued only after an owner check. Separate API, worker and execution roles restrict which components can read, write, delete, receive messages or retrieve secrets.

## Recovery, reclamation and observability

- The worker records an attempt ID and processing lease. Stale attempts cannot overwrite newer ones. A worker acknowledges the message only after a committed terminal result. Repeated delivery of a completed job leaves that result intact.
- An interrupted attempt becomes eligible after its lease expires. SQS visibility and database lease clocks can differ briefly. The observed recovery needed an additional delivery before the replacement could claim the record. Persistent queue failures are subject to SQS redrive.
- The database commits the canonical blob and cleanup entry before S3 deletion. Cleanup waits at least six minutes, checks the canonical object, then conditionally deletes only the redundant raw object using its recorded ETag. This feature uses an unversioned bucket and retains both file records. Previously processed redundant objects are outside the migration’s cleanup scope.
- The dashboard counts queued records in PostgreSQL, completions in the last 60 seconds, wait time for attempts started in the last 10 minutes, and workers that reported in the last three minutes. These application metrics differ from the SQS backlog and ECS task counts that drive scaling.
- The separate [evaluation evidence](submission/README.md) distinguishes the local AWS-backed baseline, hosted distinct-user load test, recovery drill, and incomplete hosted scaling comparison.
