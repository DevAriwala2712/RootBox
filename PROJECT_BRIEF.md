# Rootbox — Cloud Computing Semester Project (UCS531)

**Team name:** Rootbox
**Course:** UCS531 — Cloud Computing, Thapar Institute
**Team size:** 3

**Title for submission (due Aug 24, 2026):**
> Rootbox: An Elastic, Queue-Driven Cloud Pipeline for High-Volume File Ingestion and Classification

---

## 1. One-line pitch

Rootbox is a cloud pipeline where users dump piles of messy files and get them back sorted, tagged, and searchable — built to survive hundreds of uploads landing at once.

## 2. Problem statement

File intake systems break under bursts. When 300 people upload at the same time (assignment deadlines, document drives, bulk scans), naive systems either time out, drop files, or make everyone wait behind a single processing thread. Rootbox decouples upload from processing using a queue and an auto-scaling worker pool, so intake stays instant regardless of load and processing capacity grows and shrinks with demand.

## 3. Why this isn't just a "Mac cleaner"

| Local cleaner tool | Rootbox |
|---|---|
| Runs on one machine | Runs on a fleet that grows on demand |
| One user's files only | Many users, concurrent |
| Limited by your laptop's CPU | Limited only by how many workers you allow |
| Can't see across users | Cross-user dedupe, shared search index |
| No failure recovery | Killed worker → job returns to queue → another picks it up |

The differentiator is **burst absorption**, and it is only possible because of the cloud.

---

## 4. Architecture

```
Upload (web portal)
      |
      v
Object store  ──►  Queue  ──►  Worker pool (autoscales on queue depth)
 (raw files)      (job list)            |
                                        v
                                    Database (tags, metadata)
                                        |
                                        v
                                  Dashboard (live queue graph)
```

**Key design decision:** the upload endpoint never processes anything. It saves the file, drops a message on the queue, and immediately returns "accepted." That is what lets the system absorb 300 files without the browser hanging — and it is the decoupling concept from the syllabus made physical.

---

## 5. Features

### Core (must have by midway, Oct 29)
- Multi-file drag-and-drop upload
- Files stored in object storage, jobs queued
- Workers extract metadata, detect file type, generate text preview/thumbnail
- Classification — rule-based first (extension, filename patterns, keyword matching in extracted text); swap in a model later
- Results page: sorted/tagged view with filters
- Live per-file status (queued → processing → done)

### Standout — the demo centerpiece
This is what earns the marks.
- Live dashboard: queue depth, active worker count, throughput, average wait time
- **Burst mode:** fire 300 files, watch the queue spike, workers scale 1→N, backlog drain, workers scale back down
- **A/B comparison:** same 300 files with autoscaling off vs on, timings side by side. This graph is the report's headline.

### Cheap wins a desktop cleaner literally cannot do
- Cross-user duplicate detection via content hashing (dedupe storage, report savings)
- Full-text search across everything ever uploaded
- Failure handling: kill a worker mid-job, show the message reappearing on the queue and another worker picking it up. Costs almost nothing to demo, looks extremely competent.

### Stretch (only if ahead of schedule)
- OCR on scanned images/PDFs
- Small ML classifier replacing the rules
- Cost-per-1000-files comparison across scaling strategies

---

## 6. Tech stack

| Layer | AWS | GCP alternative |
|---|---|---|
| Frontend | S3 static site + CloudFront | Firebase Hosting |
| Upload API | Lambda or small ECS service | Cloud Run |
| Object storage | S3 | Cloud Storage |
| Queue | SQS | Pub/Sub |
| Workers | ECS Fargate, autoscaled on queue depth | Cloud Run jobs / GKE |
| Database | DynamoDB | Firestore |
| Metrics | CloudWatch | Cloud Monitoring |
| Security | IAM roles per service, least privilege | IAM |
| CI/CD | GitHub Actions → ECS | GitHub Actions → Cloud Run |

**Language:** Python for workers — best file-handling libraries (PyPDF, Pillow, python-docx, Tesseract for OCR). Frontend: React or plain HTML/JS, doesn't matter much.

**Cost control:** keep worker containers tiny (0.25 vCPU), run burst demos for only a few minutes, set a billing alarm at ₹500, tear down the ECS service when not demoing. Fits comfortably in free tier with discipline.

---

## 7. Team split

- **Person A — Pipeline:** S3 events, SQS, worker container, autoscaling policy. The heart of the project.
- **Person B — Processing:** worker logic — type detection, extraction, classification, dedupe hashing.
- **Person C — Frontend + observability:** upload UI, results view, live dashboard, plus the report and load-test scripts.

Everyone converges on integration two weeks before each evaluation.

---

## 8. Timeline

| Window | Goal |
|---|---|
| Now → mid-Sept | End-to-end skeleton. Upload one file, one worker processes it, result appears. Ugly is fine. |
| Mid-Sept → mid-Oct | Real processing logic, results UI, dashboard v1 |
| **Oct 29 – Nov 4** | **Midway evaluation** — demo working pipeline + autoscaling visibly kicking in. A rough version still scores well. |
| Nov → mid-Nov | A/B comparison data, failure-recovery demo, dedupe, polish |
| **Nov 26 – 29** | **Final evaluation** — burst demo, comparison graphs, report, live failure recovery |

---

## 9. Syllabus mapping (for the report)

| UCS531 topic | Where it appears in Rootbox |
|---|---|
| Scalability & elasticity | Queue-depth-triggered autoscaling, burst demo |
| Load balancing / distribution | Work distributed across worker pool |
| IaaS / PaaS / SaaS | Deployment choices justified per layer |
| Cloud storage | Object storage for raw files, dedupe via hashing |
| NoSQL databases | DynamoDB/Firestore for metadata and tags |
| Cloud security | IAM least-privilege roles, bucket policies, encryption at rest |
| Fault tolerance / resiliency | Worker kill → message redelivery → recovery |
| Utility computing / pay-per-use | Cost-per-1000-files across scaling strategies |

---

## 10. Deliverables checklist

- [ ] Project title submitted (Aug 24, 2026)
- [ ] Project proposal — problem statement and objectives
- [ ] System architecture diagram
- [ ] Working implementation
- [ ] Cloud deployment with demonstration
- [ ] GitHub repo with README
- [ ] Project report (max 5 pages)
- [ ] Final presentation and live demo

---

## Appendix — naming shortlist considered

Ordo, Nexus, Corpus, Cribrum, Taxis, Vyavastha, Kosha, Soop, Chhalni, Tarteeb, Chute, Sift, Hopper, Bindle, Scoop.
**Chosen: Rootbox.**