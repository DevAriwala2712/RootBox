# UCS531 evaluation submission

[Open the hosted workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/) with a provisioned Rootbox account, or watch the [recorded walkthrough](03-Hosted-demo.mp4?raw=true).

| Deliverable | File |
| --- | --- |
| Project proposal | [Problem statement and objectives](01-Project-proposal.pdf) |
| Architecture diagram | [Diagram](02-System-architecture.pdf) and [detailed architecture](../ARCHITECTURE.md) |
| Cloud demonstration | [Organizer recording](03-Organizer-live.mp4?raw=true) · [Current demo steps](../../README.md#try-the-hosted-organizer) · [Deployment walkthrough](03-Cloud-deployment-demo.pdf) · [Historical ingestion recording](03-Hosted-demo.mp4) |
| Working implementation | [Five-page report](05-Project-report.pdf) |
| Historical presentation | [Editable PowerPoint](06-Evaluation-presentation.pptx) and [PDF](06-Evaluation-presentation.pdf) |
| Source and deployment | [Repository walkthrough](../../README.md) and [hosted setup guide](../HOSTED_DEPLOYMENT.md) |

## Hosted Organizer release

The trusted Cognito account opens **Organizer** from the hosted workspace sidebar. A reviewer can inspect a batch in a side-by-side, IDE-style viewer, confirm a rename, save eligible UTF-8 text as a new revision, and delete or restore a file. The batch review preserves destination folders, ZIP selections, and files that the reviewer manually assigns to checklist items.

When the reviewer requests a ZIP, the API snapshots the saved selections and paths. A worker builds the archive in the background and writes it to private S3. Organizer reports **Queued**, **Building**, **Ready**, or **Failed**. The owner requests a short-lived signed download while the export is available. [Demo steps](../../README.md#try-the-hosted-organizer) · [Architecture](../ARCHITECTURE.md#organizer-review-and-zip-export)

![Hosted Rootbox Organizer reviewing a synthetic submission batch](evidence/organizer-live.jpg)

The recorded walkthrough captures an earlier hosted ingestion release and shows upload, search, file details, and dashboard metrics. [Historical ingestion recording](03-Hosted-demo.mp4)

## Historical measured results

- The local fixed-worker baseline used the live S3 and SQS services. It processed 300 files with an average batch throughput of about 172 files per minute, a 104.65-second processing span, and p95 queue wait of 95.57 seconds. [Raw baseline](evidence/fixed-local-300.json)
- In the separate hosted workload, 300 distinct Cognito users uploaded successfully. Clients verified 13 files end to end during the run, with 178 confirmation failures and 109 status polling failures. CloudWatch logs matched all 300 completed jobs by file ID. [Client run](evidence/concurrent-hosted.json) · [Worker reconciliation](evidence/concurrent-worker-reconciliation.json)
- An isolated recovery drill used live AWS S3 and SQS and Mac-based workers. The replacement completed one result in about 359 seconds after the first worker stopped. A malformed notification reached the dead-letter queue after five failed deliveries. [Recovery evidence](evidence/recovery-and-dlq.json)
- The storage drill reclaimed 1 MiB of raw S3 data and kept both logical file records. [Deduplication evidence](evidence/dedup.json)
- The hosted fixed-worker trial stopped on HTTP 502 before a complete result was saved. The retry and connection changes were applied afterward. A matched Fargate fixed-versus-autoscaled result remains pending. The accompanying ECS trace records the interrupted attempt. [Partial trace](evidence/hosted-fixed-01.ecs.jsonl)

The [300-file synthetic corpus](evidence/benchmark-corpus.zip) accompanies the raw runs. Extract it and pass the directory to the benchmark scripts using `--corpus`.
