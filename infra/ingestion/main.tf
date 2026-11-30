terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "region" { type = string }
variable "bucket_name" { type = string }
variable "name_prefix" { type = string }
variable "frontend_origin" {
  type    = string
  default = "http://127.0.0.1:5173"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "Rootbox" }
  }
}

data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "raw" {
  bucket        = var.bucket_name
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "raw" {
  bucket                  = aws_s3_bucket.raw.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_cors_configuration" "upload" {
  bucket = aws_s3_bucket.raw.id
  cors_rule {
    allowed_origins = [var.frontend_origin]
    allowed_methods = ["PUT"]
    allowed_headers = ["Content-Type", "If-None-Match"]
    max_age_seconds = 300
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "exports" {
  bucket = aws_s3_bucket.raw.id

  rule {
    id     = "expire-zip-exports"
    status = "Enabled"

    filter {
      prefix = "exports/"
    }

    expiration {
      days = 2
    }
  }
}

resource "aws_sqs_queue" "dead_letter" {
  name                      = "${var.name_prefix}-dead-letter"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "ingest" {
  name                       = "${var.name_prefix}-ingest"
  visibility_timeout_seconds = 180
  receive_wait_time_seconds  = 20
  sqs_managed_sse_enabled    = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dead_letter.arn
    maxReceiveCount     = 5
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "dead_letter" {
  queue_url = aws_sqs_queue.dead_letter.url
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.ingest.arn]
  })
}

resource "aws_sqs_queue_policy" "source_bucket" {
  queue_url = aws_sqs_queue.ingest.url
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "s3.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.ingest.arn
      Condition = {
        ArnEquals    = { "aws:SourceArn" = aws_s3_bucket.raw.arn }
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
      }
    }]
  })
}

resource "aws_s3_bucket_notification" "ingest" {
  bucket = aws_s3_bucket.raw.id
  queue {
    id            = "rootbox-upload"
    queue_arn     = aws_sqs_queue.ingest.arn
    events        = ["s3:ObjectCreated:Put"]
    filter_prefix = "raw/"
  }
  depends_on = [aws_sqs_queue_policy.source_bucket]
}

output "bucket_name" { value = aws_s3_bucket.raw.id }
output "queue_url" { value = aws_sqs_queue.ingest.url }
output "queue_arn" { value = aws_sqs_queue.ingest.arn }
output "dead_letter_url" { value = aws_sqs_queue.dead_letter.url }
