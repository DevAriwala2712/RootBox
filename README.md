# Rootbox

**Upload, search, and organize files for submission.**

Rootbox accepts mixed batches, processes files in the background, and makes extracted text and tags searchable. In the hosted Organizer preview, an authorized reviewer can inspect a batch, prepare a submission checklist, and build a ZIP. Team Rootbox built it for UCS531 Cloud Computing at Thapar Institute.

[Live workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/) · [Organizer recording](docs/submission/03-Organizer-live.mp4?raw=true) · [Hosted demo steps](#try-the-hosted-organizer) · [Historical ingestion recording](docs/submission/03-Hosted-demo.mp4?raw=true) · [Evaluation submission](docs/submission/README.md)

The deployed workspace requires a provisioned Rootbox account. The recording is available without signing in.

![Hosted Rootbox Organizer with the workspace sidebar, batch file review, and file preview](docs/submission/evidence/organizer-live.jpg)

## Try the hosted Organizer

Sign in with the provisioned trusted Cognito account and use synthetic files for the demo. The Organizer appears in that account’s workspace sidebar.

1. Upload a small mixed batch and wait for the files to finish processing. Open **Organizer** and select the batch.
2. Select a file to inspect its metadata, thumbnail when available, and extracted text in the side-by-side, IDE-style viewer. Confirm a rename, edit a supported UTF-8 source to create a new revision, or confirm deletion and restore the file from **Removed files**. Text editing supports processed TXT, Markdown, CSV, and JSON files up to 100 KB.
3. In **Files**, search or filter the batch. Use **Select all** to select visible ready rows and move, include, or exclude them together. Open **Checklist**, assign files to items, and select **Save review**. An item is complete when its assigned file has processed successfully and is included in the ZIP.
4. Open **ZIP export** and select **Build ZIP**. Confirm if any required items are incomplete. Rootbox saves a snapshot of the selected processed files and paths, builds the ZIP in the background, and shows its status. Select **Download ZIP** when it is ready. Downloads use a short-lived signed link, and exports are available in the app for 24 hours from the request.

The [current Organizer recording](docs/submission/03-Organizer-live.mp4?raw=true) shows the right-hand preview, delete confirmation, and submission preset. The earlier hosted recording covers bulk upload, full-text search, file details, and the pipeline dashboard. [Watch the historical ingestion demo](docs/submission/03-Hosted-demo.mp4?raw=true)

## Inside the workspace

### Search processed files

Search file names, tags, types, and extracted text. The search below finds `supplier` inside three files with different formats.

![Rootbox Results screen with a supplier search returning CSV, text, and JSON files tagged by the pipeline](docs/submission/evidence/hosted-results.jpg)

<details>
<summary>See the historical file detail view and extracted text</summary>

![Rootbox file details dialog showing the finance and document tags, extracted invoice text, and the Get original action](docs/submission/evidence/hosted-detail.jpg)

</details>

### Monitor the pipeline

The dashboard reports queue depth, workers reporting, throughput, and average wait. The screenshot shows the queue after a short hosted batch finished.

![Rootbox dashboard showing an empty queue, one reporting worker, three files per minute, and 2.7 seconds average wait](docs/submission/evidence/hosted-dashboard.jpg)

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
    API -->|"Status, search, review and export snapshots"| DB
    DB -->|"Pending export jobs"| Worker
    Worker -->|"ZIP output"| S3
```

The browser sends file bytes directly to S3. SQS delivers raw-object notifications to workers, which extract text, assign tags, and commit results to PostgreSQL. Fargate workers also claim export jobs from PostgreSQL and write finished ZIPs to private S3 storage. The API authorizes searches, previews, and downloads. The hosted stack runs in AWS Mumbai.

[Detailed architecture and security boundaries](docs/ARCHITECTURE.md) · [AWS deployment and setup](docs/HOSTED_DEPLOYMENT.md) · [Worker behavior and supported formats](backend/PROCESSING.md)

## Historical evaluation evidence

| Trial | Observed result |
| --- | --- |
| Hosted load with 300 distinct Cognito users | Worker logs accounted for all 300 processed files. Clients verified 13 end to end during the run. |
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
| Cloud demonstration | [Current hosted Organizer steps](#try-the-hosted-organizer) · [Deployment walkthrough](docs/submission/03-Cloud-deployment-demo.pdf) · [Historical ingestion recording](docs/submission/03-Hosted-demo.mp4?raw=true) |
| Report and historical presentation | [Five-page report](docs/submission/05-Project-report.pdf) · [Presentation PDF](docs/submission/06-Evaluation-presentation.pdf) · [Editable PowerPoint](docs/submission/06-Evaluation-presentation.pptx) |
| Project plans | [Semester release scope](docs/ROADMAP.md) · [Original semester plan](docs/PROJECT_PLAN.md) |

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

Set `ROOTBOX_ENABLE_ORGANIZER=1` for the local API when using development-token sign-in. Apply the database migrations and start the API in the first terminal.

```sh
python -m backend.migrate
uvicorn backend.app:app_from_env --factory --host 127.0.0.1 --port 8000
```

Start `python -m backend.worker` in the second terminal and `npm run dev -- --port 5173 --strictPort` in the third. Open `http://127.0.0.1:5173/` and use the configured development token.

```sh
python -m pip install -r backend/requirements-test.txt
python -m pytest backend/tests scripts
npm test
npm run build
python scripts/check_live_pipeline.py --api http://127.0.0.1:8000
```

Set `ROOTBOX_TEST_DATABASE_URL` to an isolated PostgreSQL database to include database-backed tests. The live smoke check exercises AWS ingestion with a synthetic file. Local S3 permissions for ZIP export are documented in the hosted setup guide.

[Local AWS setup and permissions](docs/LIVE_SETUP.md) · [Hosted deployment with Cognito](docs/HOSTED_DEPLOYMENT.md)

</details>

| Code | Purpose |
| --- | --- |
| [`src/`](src) | React workspace and cloud API adapter |
| [`backend/`](backend) | FastAPI, worker, extraction, database migrations, and tests |
| [`infra/`](infra) | Terraform for cloud services and scaling |
| [`scripts/`](scripts) | Live smoke test and benchmark runners |
| [`legacy/replit/`](legacy/replit) | Earlier prototype archived with its Git history |
