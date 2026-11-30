# Connect Rootbox to AWS

This guide covers the local API and worker with real AWS ingestion services. For the verified hosted topology, see [the architecture](ARCHITECTURE.md) and [the hosted deployment guide](HOSTED_DEPLOYMENT.md).

## Sign in from this Mac

1. Install [AWS CLI v2 for macOS](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and run `aws --version`.
2. For an account with IAM Identity Center, use the following commands. The wizard asks for the SSO portal URL, its region, your role, and a default service region. The SSO region and service region can differ. Use the account's approved credential method if it provides a different sign-in flow.
   
   ```sh
   aws configure sso --profile rootbox
   aws sso login --profile rootbox
   aws sts get-caller-identity --profile rootbox
   ```

   The shared credentials file on this Mac currently produces a parse error. With SSO, you can bypass that file for your shell while preserving it by running `export AWS_SHARED_CREDENTIALS_FILE="$HOME/.aws/rootbox-credentials"` before configuring the profile. If you use a non-SSO profile, follow your account's approved credential setup and use that alternate credentials file if needed. [AWS CLI SSO setup](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html)
3. Share the working profile name, chosen AWS service region, S3 bucket name and SQS queue URL if those resources already exist. If they need provisioning, share the region and tell us which are missing. Don't send credentials or tokens in chat.

## Choose PostgreSQL

A real PostgreSQL server on the Mac is suitable for the first live S3/SQS smoke check. If Docker is available, `docker compose up -d postgres` from Rootbox starts a local PostgreSQL server. For a hosted deployment, use a dedicated PostgreSQL database reachable from the API and worker. Keep production databases private. Set `ROOTBOX_DATABASE_URL` securely in the environment the services will use. Notify us when it is ready or if you want the database provisioned with the deployment.

## Start the services once access is ready

From the project root, install dependencies into a Python 3.11+ virtual environment, then set the settings below in the shell that starts the API and worker. The upload guide describes the remaining authentication settings.

```sh
export AWS_PROFILE=rootbox
export AWS_DEFAULT_REGION=YOUR_REGION
export ROOTBOX_BUCKET=YOUR_BUCKET
export ROOTBOX_QUEUE_URL=YOUR_QUEUE_URL
python -m backend.migrate
uvicorn backend.app:app_from_env --factory --host 127.0.0.1 --port 8000
```

With the same settings, start `python -m backend.worker` and `npm run dev` in separate terminals. Run `python3 scripts/check_live_pipeline.py --api http://127.0.0.1:8000` with the development access token already set in its environment. The script checks that AWS accepts the file and that the worker saves classified text.

## Try the batch organizer with trusted files

Set `ROOTBOX_ENABLE_ORGANIZER=1` in the local API environment and restart the API. Upload a test batch and select **Organize batch** next to any completed file. The table shows every file in that batch, its processing status, and the reason for each folder suggestion. Select **Refresh suggestions** if files are still processing. Try `receipt.txt` and a second file containing both `invoice` and `contract`.

Keep the organizer disabled on public deployments until malware scanning is in place.

## Create S3 and SQS from Terraform when needed

The `infra/ingestion` configuration is for a fresh, dedicated bucket and queues. It creates a private bucket, upload CORS, a standard queue, a dead-letter queue, and a bucket notification confined to `raw/`. Use the settings for your approved account and service region when reviewing the plan.

```sh
terraform -chdir=infra/ingestion init
terraform -chdir=infra/ingestion plan \
  -var region=YOUR_REGION -var bucket_name=YOUR_UNIQUE_BUCKET -var name_prefix=rootbox
```

Terraform here covers ingestion resources. See the ECS section for the separate scaling policy. ECS services and hosted PostgreSQL still need deployment configuration. For existing buckets, preserve their current notifications and configure the Rootbox rule separately.

## Measure performance on AWS

After a live smoke check passes, prepare a dedicated development corpus. Collect a fixed-one-worker run and an autoscaled run with the same corpus, client count, initial worker count, and starting queue conditions.

```sh
python3 scripts/benchmark_live.py --api http://127.0.0.1:8000 \
  --corpus PATH_TO_TEST_FILES --condition fixed --clients 8 --output fixed-01.json
```

Use `--condition autoscale` and a new output filename after enabling autoscaling. The flag labels each run and leaves AWS settings to your operator. Repeat each condition at least three times. Outputs contain per-file timings and pipeline metric observations. The runner supports up to 300 files and 16 bounded parallel transfers. See the [submission evidence](submission/README.md) for the separate hosted 300-user trial and the status of the fixed-versus-autoscaled comparison.

## Current scope

Results searches the entire processed collection in PostgreSQL. Identical content is grouped within one authenticated account using SHA-256. Existing records get searchable text from migration 003, and duplicate detection applies to jobs processed after that migration. Downloads use the authorized canonical object. When reclamation is enabled, the worker verifies the canonical copy and removes eligible redundant objects after the upload URL expires. See the hosted guide for permissions and existing-data scope. Retry requests are written to PostgreSQL before being sent to SQS. The dashboard shows actual database observations and reporting worker heartbeats.

## Configure ECS worker scaling

The backend image supports both services. Run the image default command for the API and set the worker command to `python -m backend.worker`. Deploy a worker ECS service with one task and enable Container Insights on its cluster. Give the API and worker different task roles. Keep the database and its credentials private and available to both services.

The `infra/autoscaling` configuration attaches a target tracking policy to that dedicated worker service. It divides visible SQS backlog by the running ECS task count. Set the target from acceptable queue wait divided by measured mean processing time, then tune after a pilot. The module configures a range of 1–8 workers and slower scale-in than scale-out. It expects the ECS service, SQS queue and Container Insights to exist. Avoid managing the same scaling target in multiple Terraform states. [AWS ECS backlog scaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-autoscaling-queue.html)

For the one-worker benchmark, suspend the scaling policy and confirm there is one running worker before uploading. For the autoscaling benchmark, resume the policy and start with one running worker. Record the ECS task count independently when evaluating the pace of scaling.

The `infra/services` configuration creates the API and worker Fargate services in an existing VPC and cluster. Provide private subnets, security groups, an HTTPS ALB with an IP target group checking `/healthz`, the two task roles, and the image execution role. Private tasks need connectivity to ECR, S3, Secrets Manager, CloudWatch Logs, and SQS. Store the PostgreSQL DSN in Secrets Manager and grant the execution role permission to read it. Supply the secret ARN in Terraform. Apply migrations from a host with database access before starting tasks. Build and push the shared image for Linux x86-64 using `backend/Dockerfile`. The frontend deployment needs `VITE_ROOTBOX_API_URL` set to the HTTPS API origin at build time.
