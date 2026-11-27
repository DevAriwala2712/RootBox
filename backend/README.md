# Rootbox upload service

See the [live setup guide](../docs/LIVE_SETUP.md) for AWS sign-in, provisioning, and benchmarks.

This slice covers authenticated upload sessions, direct object transfers, verification, and persistent file history. Run the [processing worker](PROCESSING.md) to classify verified uploads. The frontend connects to the API at http://127.0.0.1:8000 by default. Set VITE_ROOTBOX_API_URL for a different endpoint.

## Run with PostgreSQL and S3

From the project root, start local PostgreSQL and install the backend:

```sh
docker compose up -d postgres
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
export ROOTBOX_DATABASE_URL=postgresql://rootbox:rootbox-local@127.0.0.1:54329/rootbox
python -m backend.migrate
```

Use a private S3 bucket you control. Set `ROOTBOX_BUCKET` and `AWS_DEFAULT_REGION`. Configure the server's AWS credentials through the normal SDK credential chain. Grant the API `s3:PutObject` and `s3:GetObject` on the bucket's `raw/*` objects, and `s3:ListBucket` on the dedicated bucket so missing objects can be distinguished from permission failures. Configure S3 bucket CORS for the exact frontend origin, the PUT method, and the Content-Type and If-None-Match request headers.

For loopback development, generate a static token with `openssl rand -hex 32` and set it in `ROOTBOX_DEV_TOKEN`. To use Cognito access tokens, set `ROOTBOX_COGNITO_ISSUER` and `ROOTBOX_COGNITO_CLIENT_ID`. Each token subject has a private file history. Shared workspace membership and Cognito hosted sign-in are follow-up work. Set `ROOTBOX_CORS_ORIGINS` if using a frontend origin other than localhost or 127.0.0.1 on port 5173.

```sh
uvicorn backend.app:app_from_env --factory --host 127.0.0.1 --port 8000
```

In another terminal:

```sh
VITE_ROOTBOX_API_URL=http://127.0.0.1:8000 npm run dev -- --strictPort
```

Open the frontend URL and enter the access token in the Connect form. Select some small files. Their verified status should survive reload and, after reconnecting with the same identity, a new session. Uploads with missing bytes or incorrect length remain incomplete. If the bytes reached storage before the browser lost its connection, use **Verify** to recover the existing record.

The presigned PUT is scoped to one unique object, expires after five minutes, and requires the declared byte length and an overwrite prevention header. The API checks stored length before transitioning to queued. S3 object-created notifications put work on SQS when the processing worker is configured.

## Checks

```sh
pip install -r backend/requirements-test.txt
ROOTBOX_TEST_DATABASE_URL=postgresql://rootbox:rootbox-local@127.0.0.1:54329/rootbox python -m pytest backend/tests
npm test
npm run build
```

Use a disposable PostgreSQL database for tests. The tests create records and use Moto to simulate S3. A live AWS smoke test should verify bucket permissions, browser CORS, and signed upload behavior before deployment.


## Verify the live connection

Use a dedicated development bucket, queue, and database. Load AWS credentials through a working named profile or runtime role and keep secrets in the local environment or secret manager. Leave `ROOTBOX_S3_ENDPOINT_URL` and `ROOTBOX_SQS_ENDPOINT_URL` unset for AWS. Start the API and worker, then run:

```sh
python3 scripts/check_live_pipeline.py --api http://127.0.0.1:8000
```

Set `ROOTBOX_SMOKE_TOKEN` to a valid API access token in the environment, or use the configured local `ROOTBOX_DEV_TOKEN`. The check adds one synthetic file to the development workspace. It requires an HTTPS AWS S3 upload URL and waits for the worker to return the stored text and finance tag. The generated row and object remain available for inspection.
