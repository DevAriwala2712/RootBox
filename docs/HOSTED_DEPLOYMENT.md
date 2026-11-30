# Rootbox hosted deployment

[Open the deployed workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/). Sign-in requires a provisioned Cognito account.

The Terraform configuration in `infra/hosted` creates a dedicated deployment in AWS Mumbai. Amplify Hosting publishes the React bundle. API Gateway terminates HTTPS and reaches the internal load balancer over a VPC link. The API and workers run as separate ECS Fargate services and connect over TLS to private RDS PostgreSQL. S3 events feed SQS, and Cognito issues access tokens to the browser using authorization code with PKCE. The cluster publishes Container Insights metrics for worker scaling.

The deployment expects a default VPC with two default subnets in separate Availability Zones. Fargate tasks use public IPv4 for outbound HTTPS to AWS services, with inbound traffic limited to the internal load balancer security group. The database has no public address. Benchmark with a dedicated deployment, corpus, and synthetic accounts.

## Publish the backend image

Create an ECR repository in the deployment region. Build and push the backend for Linux x86-64 with an immutable version tag or digest.

```sh
docker buildx build --platform linux/amd64 --push \
  -f backend/Dockerfile -t "$ROOTBOX_ECR_IMAGE" .
```

Set `TF_VAR_image` to the complete ECR image reference and `TF_VAR_database_password` to a generated password held securely outside the repository. Use Terraform 1.11 or later. Terraform sends the password only to the write-only resource arguments. Keep the state and infrastructure plans private. Review the cost for the selected region and idle time. ECS, the load balancer, RDS, and public addresses can incur charges until removed.

```sh
terraform -chdir=infra/hosted init
terraform -chdir=infra/hosted plan
terraform -chdir=infra/hosted apply
```

## Publish the frontend and test

Read the Amplify app, API URL, Cognito domain, and browser client ID from the Terraform outputs. Build with the three environment variables and manually deploy a ZIP containing the contents of `dist/` to the Amplify `main` branch.

```sh
VITE_ROOTBOX_API_URL="$(terraform -chdir=infra/hosted output -raw api_url)" \
VITE_ROOTBOX_COGNITO_DOMAIN="$(terraform -chdir=infra/hosted output -raw cognito_domain)" \
VITE_ROOTBOX_COGNITO_CLIENT_ID="$(terraform -chdir=infra/hosted output -raw cognito_browser_client)" \
npm run build
```

Managed sign-in uses the HTTPS frontend root for its callback and logout. The pool accepts administrator-created users. Provision an evaluation account securely and keep its credentials outside the repository. For the API smoke test, supply a Cognito access token as `ROOTBOX_SMOKE_TOKEN` and run `scripts/check_live_pipeline.py` against the HTTPS API origin.

To enable the organizer preview for one trusted account, set `organizer_preview_owner` to the Cognito issuer followed by a colon and that account's subject ID. Terraform passes the value as `ROOTBOX_ORGANIZER_PREVIEW_OWNER` to the API. An empty value disables hosted preview access. Use trusted files for this preview and require malware scanning before broader access.

## Experiments

Generate the graphics-heavy PDF corpus with `scripts/generate_scaling_corpus.py DIRECTORY 300` using ReportLab. Use the same file bytes and client count for each condition, with equivalent starting database and queue conditions. Provide a private file containing an evaluation access token. The hosted wrapper configures the scaling target, verifies an empty queue and one task, and records ECS/SQS observations independently from the API measurements.

```sh
python scripts/hosted_experiment.py --cluster "$ROOTBOX_CLUSTER" --service "$ROOTBOX_WORKER_SERVICE" \
  --queue "$ROOTBOX_QUEUE_URL" --api "$ROOTBOX_API_URL" --runner scripts/benchmark_live.py \
  --corpus "$ROOTBOX_CORPUS" --condition fixed --token-file "$ROOTBOX_TOKEN_PATH" --output fixed-01.json
```

Repeat with `--condition autoscale` and a separate output file. Record three runs for each condition if time allows, and retain every run including failures. The distinct-user runner takes one Cognito access token per line in a private file. Give each subject one fixture, begin all client flows together, and retain the raw timings.

```sh
python scripts/benchmark_concurrent.py --api "$ROOTBOX_API_URL" --corpus "$ROOTBOX_CORPUS" \
  --clients 300 --condition fixed --tokens-file "$ROOTBOX_USER_TOKENS" --output concurrent-01.json
```

## Storage reclamation

The worker records one canonical raw object per owner and content hash. Reclamation is enabled on the hosted worker. It schedules redundant objects for cleanup no sooner than six minutes after processing to allow the signed PUT to expire. A transaction preserves both file records, and the worker verifies the canonical object before conditionally deleting the redundant object by its recorded ETag. It requires an unversioned bucket and worker access to `s3:GetBucketVersioning`, `s3:ListBucket`, `s3:GetObject` and conditional `s3:DeleteObject` on `raw/*`. Existing file records remain readable. The migration leaves already-processed redundant objects in place.
