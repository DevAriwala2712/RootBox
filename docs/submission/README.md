# UCS531 evaluation submission

[Open the hosted workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/) with a provisioned Rootbox account, or watch the [recorded walkthrough](03-Hosted-demo.mp4?raw=true).

| Deliverable | File |
| --- | --- |
| Project proposal | [Problem statement and objectives](01-Project-proposal.pdf) |
| Architecture diagram | [Diagram](02-System-architecture.pdf) and [detailed architecture](../ARCHITECTURE.md) |
| Cloud demonstration | [Deployment walkthrough](03-Cloud-deployment-demo.pdf) and [hosted screen recording](03-Hosted-demo.mp4?raw=true) |
| Working implementation | [Five-page report](05-Project-report.pdf) |
| Presentation | [Editable PowerPoint](06-Evaluation-presentation.pptx) and [PDF](06-Evaluation-presentation.pdf) |
| Source and deployment | [Repository walkthrough](../../README.md) and [hosted setup guide](../HOSTED_DEPLOYMENT.md) |

## Measured results

- The local fixed-worker baseline used the live S3 and SQS services. It processed 300 files with an average batch throughput of about 172 files per minute, a 104.65-second processing span, and p95 queue wait of 95.57 seconds. [Raw baseline](evidence/fixed-local-300.json)
- In the separate hosted workload, 300 distinct Cognito users uploaded successfully. Clients verified 13 files end to end during the run, with 178 confirmation failures and 109 status polling failures. CloudWatch logs matched all 300 completed jobs by file ID. [Client run](evidence/concurrent-hosted.json) · [Worker reconciliation](evidence/concurrent-worker-reconciliation.json)
- An isolated recovery drill used live AWS S3 and SQS and Mac-based workers. The replacement completed one result in about 359 seconds after the first worker stopped. A malformed notification reached the dead-letter queue after five failed deliveries. [Recovery evidence](evidence/recovery-and-dlq.json)
- The storage drill reclaimed 1 MiB of raw S3 data and kept both logical file records. [Deduplication evidence](evidence/dedup.json)
- The hosted fixed-worker trial stopped on HTTP 502 before a complete result was saved. The retry and connection changes were applied afterward. A matched Fargate fixed-versus-autoscaled result remains pending. The accompanying ECS trace records the interrupted attempt. [Partial trace](evidence/hosted-fixed-01.ecs.jsonl)

The [300-file synthetic corpus](evidence/benchmark-corpus.zip) accompanies the raw runs. Extract it and pass the directory to the benchmark scripts using `--corpus`.
