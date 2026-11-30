# Rootbox

Rootbox is a cloud workspace for bulk file uploads, background classification, and full-text search. Team Rootbox built it for UCS531 Cloud Computing at Thapar Institute.

**[Open the deployed workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/)** · [Recorded demo](docs/submission/03-Hosted-demo.mp4?raw=true) · [Architecture](docs/ARCHITECTURE.md) · [Project report](docs/submission/05-Project-report.pdf) · [Roadmap](docs/ROADMAP.md)

The deployed workspace requires a provisioned Rootbox account. The recording is available without signing in.

![Rootbox hosted upload screen showing four files marked Done and 100% verified upload progress](docs/submission/evidence/hosted-upload.jpg)

*The hosted workspace accepts multiple files and shows upload progress and per-file processing status.*

## Inside the workspace

### Search processed files

Search file names, tags, types, and extracted text. The search below finds `supplier` inside three files with different formats.

![Rootbox Results screen with a supplier search returning CSV, text, and JSON files tagged by the pipeline](docs/submission/evidence/hosted-results.jpg)

<details>
<summary>See the file details and extracted text</summary>

![Rootbox file details dialog showing the finance and document tags, extracted invoice text, and the Get original action](docs/submission/evidence/hosted-detail.jpg)

</details>

### Monitor the pipeline

The dashboard reports queue depth, workers reporting, throughput, and average wait. The screenshot shows the queue after a short hosted batch finished.

![Rootbox dashboard showing an empty queue, one reporting worker, three files per minute, and 2.7 seconds average wait](docs/submission/evidence/hosted-dashboard.jpg)

### Preview batch organization

The repository includes a limited preview that suggests folders from keywords and explains each suggestion. Try it with [trusted files in a local workspace](docs/LIVE_SETUP.md#try-the-batch-organizer-with-trusted-files). Editable folders, ZIP export, the missing-file checklist, signed-in collection links, and optional Gemini sorting are on the [product roadmap](docs/ROADMAP.md).

## How it works

```mermaid
flowchart LR
    UI["React on Amplify"]
    Auth["Cognito"]
    API["FastAPI on Fargate"]
    S3["Private S3"]
    SQS["SQS"]
    Worker["Fargate worker"]
    DB["RDS PostgreSQL"]

    UI --> Auth
    UI -->|"API Gateway and internal ALB"| API
    UI -->|"Signed upload"| S3
    S3 -->|"Object-created event"| SQS --> Worker
    Worker -->|"Classify and index"| DB
    API -->|"Status and search"| DB
```

The browser sends file bytes directly to S3. SQS delivers object-created notifications to workers, which extract text, assign tags, and commit results to PostgreSQL. The API authorizes searches, previews, and downloads. The hosted stack runs in AWS Mumbai.

[Detailed architecture and security boundaries](docs/ARCHITECTURE.md) · [AWS deployment and setup](docs/HOSTED_DEPLOYMENT.md) · [Worker behavior and supported formats](backend/PROCESSING.md)

## Evaluation evidence

| Trial | Observed result |
| --- | --- |
| Hosted load with 300 distinct Cognito users | All 300 files processed. Clients verified 13 end to end during the run. |
| Worker loss and dead-letter routing | A replacement saved one result after redelivery. A separate malformed notification reached the dead-letter queue after five failed deliveries. |
| S3 deduplication | Reclaimed 1 MiB while preserving both file records. |

The matched hosted fixed-versus-autoscaled comparison is pending. [Read the measurements and limitations](docs/submission/README.md) · [Browse the raw evidence and test corpus](docs/submission/evidence)

<details>
<summary>View the measured one-worker queue trace</summary>

![Measured queue depth peaking near 286 files and falling to zero over the AWS-backed benchmark with one Mac-based worker](docs/submission/evidence/queue-study.png)

The baseline used live S3 and SQS with the API, worker, and PostgreSQL running on a Mac.

</details>

## Submission and documentation

| Deliverable | Open |
| --- | --- |
| Proposal | [Problem statement and objectives](docs/submission/01-Project-proposal.pdf) |
| System diagram | [Architecture PDF](docs/submission/02-System-architecture.pdf) |
| Cloud demonstration | [Walkthrough notes](docs/submission/03-Cloud-deployment-demo.pdf) · [Screen recording](docs/submission/03-Hosted-demo.mp4?raw=true) |
| Report and presentation | [Five-page report](docs/submission/05-Project-report.pdf) · [Presentation PDF](docs/submission/06-Evaluation-presentation.pdf) · [Editable PowerPoint](docs/submission/06-Evaluation-presentation.pptx) |
| Development plans | [Product roadmap](docs/ROADMAP.md) · [Original semester plan](docs/PROJECT_PLAN.md) |

## Run Rootbox

<details>
<summary>Local workspace with live AWS ingestion</summary>

Install Node.js for the Vite version in `package-lock.json` and Python 3.11 or newer. Use an existing PostgreSQL database or run `docker compose up -d postgres`. The app also needs a private S3 bucket and a standard SQS queue.

```sh
npm ci
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

Set `ROOTBOX_DATABASE_URL`, `AWS_PROFILE`, `AWS_DEFAULT_REGION`, `ROOTBOX_BUCKET`, and `ROOTBOX_QUEUE_URL` for both backend processes. Configure `ROOTBOX_DEV_TOKEN` for local sign-in. AWS browser login users may need `pip install 'boto3[crt]'`. Keep credentials and tokens outside version control.

Apply the database migrations and start the API in the first terminal:

```sh
python -m backend.migrate
uvicorn backend.app:app_from_env --factory --host 127.0.0.1 --port 8000
```

Start `python -m backend.worker` in the second terminal and `npm run dev -- --port 5173 --strictPort` in the third. Open `http://127.0.0.1:5173/` and use the configured development token.

```sh
python scripts/check_live_pipeline.py --api http://127.0.0.1:8000
npm test
npm run build
```

[Local AWS setup and permissions](docs/LIVE_SETUP.md) · [Hosted deployment with Cognito](docs/HOSTED_DEPLOYMENT.md)

</details>

| Code | Purpose |
| --- | --- |
| [`src/`](src) | React workspace and cloud API adapter |
| [`backend/`](backend) | FastAPI, worker, extraction, database migrations, and tests |
| [`infra/`](infra) | Terraform for cloud services and scaling |
| [`scripts/`](scripts) | Live smoke test and benchmark runners |
| [`legacy/replit/`](legacy/replit) | Earlier prototype archived with its Git history |
