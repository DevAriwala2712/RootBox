# Run the Rootbox worker

Set up PostgreSQL, the upload API, and the frontend using [the upload guide](README.md). Install the updated Python requirements and apply the database migrations before starting the API and worker.

```sh
pip install -r backend/requirements.txt
python -m backend.migrate
export ROOTBOX_QUEUE_URL='https://sqs.REGION.amazonaws.com/ACCOUNT/rootbox-ingest'
python -m backend.worker
```

Use a dedicated **standard SQS queue in the same AWS region as the bucket**. Grant the S3 service principal permission to send to that queue and restrict the policy to the source bucket ARN and bucket owner's account. On the bucket, add an object-created notification for the `raw/` prefix. Configure the notification before uploading your test files. The prefix keeps generated thumbnails under `previews/` from entering the ingestion queue. [S3 notification destinations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/notification-how-to-event-types-and-destinations.html) · [Queue policy example](https://docs.aws.amazon.com/AmazonS3/latest/userguide/grant-destinations-permissions-to-s3.html)

The worker needs `sqs:ReceiveMessage` and `sqs:DeleteMessage` on the ingestion queue, `s3:GetObject` on `raw/*`, `s3:PutObject` on `previews/*`, and bucket-level `s3:ListBucket` to distinguish missing objects. The API also needs `s3:GetObject` on `previews/*` to sign private thumbnail URLs. For an emulator, set `ROOTBOX_SQS_ENDPOINT_URL` and `ROOTBOX_S3_ENDPOINT_URL`.

Upload a text file containing the word “invoice”, a PNG, and a corrupt PDF. The text file should appear in Results with a finance tag, the image should show its pixel dimensions and thumbnail, and the corrupt PDF should report failure in Upload. Text-based PDFs and DOCX files produce text previews. Scanned PDFs show an OCR note. Unsupported formats and files above 25 MB remain available as metadata records. Extraction is limited to 25 seconds, 25 PDF pages, 100,000 characters, and 20 megapixels per image.

PostgreSQL stores status and attempt ownership. The worker acknowledges messages after committing the result. Creating an upload session before signing its URL allows the worker to handle events before the browser confirms the transfer. Repeated deliveries of completed work leave its result unchanged. The worker leaves transient failures for redelivery. Configure a queue redrive policy for a deployment. Owner-authorized retry requests are saved in PostgreSQL before a worker sends them to SQS. The dashboard reports PostgreSQL state and worker heartbeats. The live recovery and dead-letter outcomes are recorded in the [evaluation evidence](../docs/submission/README.md).

Results searches all processed records for the authenticated owner through PostgreSQL. See the live setup guide for benchmark and deployment instructions.
