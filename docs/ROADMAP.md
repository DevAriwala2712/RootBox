# Rootbox semester release scope

[Repository overview](../README.md) · [Hosted workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/) · [Current architecture](ARCHITECTURE.md)

## Delivered workflows

| Workflow | Semester release |
| --- | --- |
| Ingestion | Authenticated bulk upload to private S3. An SQS-backed worker classifies files and extracts supported text. |
| Results | Search by name, content, type, and tags. Inspect details and excerpts in the file viewer. |
| Organizer | Suggested destinations, saved folder changes and exclusions, duplicate selection, and a right-hand viewer. Rename, text revisions, deletion, and restoration require confirmation. |
| Checklist | Required or optional items, a five-item semester preset, and manual file assignment. An item is complete when its file has processed and is included in the export. |
| ZIP export | Queue a snapshot of saved selections and paths. Check job status, then request a short-lived download link for the private ZIP. |

The Organizer is available to one trusted account in the hosted preview. Use trusted fixtures for demos.

## Further validation

Malware screening is required before opening the Organizer to general uploads. The matched fixed-versus-autoscaled Fargate comparison remains incomplete. The [evaluation submission](submission/README.md) distinguishes these limitations from the verified rollout, historical load test, and worker recovery evidence.
