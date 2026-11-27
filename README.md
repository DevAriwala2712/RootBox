# Rootbox

Rootbox is a queue-driven file ingestion and classification system built by Team Rootbox for UCS531 Cloud Computing at Thapar Institute. The browser uploads files directly to private S3 storage. An S3 event creates an SQS job, a Python worker extracts metadata and text, and PostgreSQL stores the result for search and reporting.

## Hosted demo

[Open Rootbox on AWS](https://main.d2itl3lzg3o04b.amplifyapp.com/). Sign in with an administrator-provisioned Cognito account. A [recorded walkthrough](docs/submission/03-Hosted-demo.mp4) is available for reviewers.

AWS Amplify serves the React frontend. API Gateway, an internal ALB, ECS Fargate, private RDS PostgreSQL, S3, and SQS run in Mumbai. The [architecture guide](docs/ARCHITECTURE.md) details the request flows, data model, security boundaries, recovery, and scaling configuration.

## Evaluation materials

The [submission index](docs/submission/README.md) links to the proposal, architecture diagram, five-page report, presentation, screenshots, and raw test evidence. The hosted 300-user test processed all 300 files. Clients verified 13 completions during the run. The matched hosted fixed-versus-autoscaled comparison remains pending.

## Run the project

Requirements include Node.js for the Vite version in `package-lock.json`, Python 3.11 or newer, PostgreSQL, a private S3 bucket, and a standard SQS queue. You can start a real local PostgreSQL service with `docker compose up -d postgres` or use an existing development database.

```sh
npm ci
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

Configure `ROOTBOX_DATABASE_URL`, `AWS_PROFILE`, `AWS_DEFAULT_REGION`, `ROOTBOX_BUCKET`, and `ROOTBOX_QUEUE_URL` in both backend terminals. Use a local development token in `ROOTBOX_DEV_TOKEN`, or configure the Cognito issuer and client ID for JWT validation. AWS browser login users may need `pip install 'boto3[crt]'`. Keep credentials and tokens outside version control.

Apply the database migrations and run the API, worker, and frontend in three terminals.

```sh
python -m backend.migrate
uvicorn backend.app:app_from_env --factory --host 127.0.0.1 --port 8000
```

```sh
python -m backend.worker
```

```sh
npm run dev -- --port 5173 --strictPort
```

Open `http://127.0.0.1:5173/` and enter your workspace token in the Connect form. Run the live smoke test with the token in the invoking shell.

```sh
python scripts/check_live_pipeline.py --api http://127.0.0.1:8000
npm test
npm run build
```

Read the [live setup guide](docs/LIVE_SETUP.md) for AWS permissions, Terraform, and experiment commands. Read the [processing guide](backend/PROCESSING.md) for the S3 event rule, worker settings, and supported formats.

## Repository map

| Path | Contents |
| --- | --- |
| `src/` | React upload, results, dashboard, and cloud API adapter |
| `backend/` | FastAPI, worker, parsers, database migrations, and tests |
| `infra/` | Terraform for ingestion, Fargate services, and autoscaling |
| `scripts/` | Live smoke test and benchmark runner |
| `docs/` | Architecture, deployment, evaluation materials, and original plan |
| `legacy/replit/` | Earlier prototype retained with its original Git history |

The database identifies same-account duplicates by SHA-256 and serves an authorized canonical download. When enabled on an unversioned bucket, the worker verifies the canonical copy and reclaims redundant objects after the upload URL expires. The audited submission excludes credentials, Terraform state, runtime data, and installed dependencies.
