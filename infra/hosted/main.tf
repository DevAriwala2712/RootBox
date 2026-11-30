terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "image" {
  type        = string
  description = "Versioned private ECR URI for the Rootbox backend image."
}

variable "database_password" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "organizer_preview_owner" {
  type        = string
  description = "Cognito issuer and subject for the single hosted organizer preview account."
  default     = ""
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "Rootbox", Deployment = "hosted" }
  }
}

data "aws_caller_identity" "current" {}

data "aws_vpc" "demo" {
  default = true
}

data "aws_subnets" "demo" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.demo.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

locals {
  name       = "rootbox-hosted"
  identifier = "${local.name}-${data.aws_caller_identity.current.account_id}-${var.region}"
  subnet_ids = slice(sort(data.aws_subnets.demo.ids), 0, 2)
  web_origin = "https://${aws_amplify_branch.web.branch_name}.${aws_amplify_app.web.default_domain}"
}

resource "aws_security_group" "component" {
  for_each    = toset(["api-link", "load-balancer", "tasks", "database"])
  name        = "${local.name}-${each.key}"
  description = "Rootbox hosted ${each.key}"
  vpc_id      = data.aws_vpc.demo.id
}

resource "aws_vpc_security_group_ingress_rule" "load_balancer" {
  security_group_id            = aws_security_group.component["load-balancer"].id
  referenced_security_group_id = aws_security_group.component["api-link"].id
  ip_protocol                  = "tcp"
  from_port                    = 80
  to_port                      = 80
}

resource "aws_vpc_security_group_ingress_rule" "api_tasks" {
  security_group_id            = aws_security_group.component["tasks"].id
  referenced_security_group_id = aws_security_group.component["load-balancer"].id
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
}

resource "aws_vpc_security_group_ingress_rule" "database" {
  security_group_id            = aws_security_group.component["database"].id
  referenced_security_group_id = aws_security_group.component["tasks"].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "internal" {
  for_each = {
    api-link      = { destination = "load-balancer", port = 80 }
    load-balancer = { destination = "tasks", port = 8000 }
    tasks         = { destination = "database", port = 5432 }
  }
  security_group_id            = aws_security_group.component[each.key].id
  referenced_security_group_id = aws_security_group.component[each.value.destination].id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_egress_rule" "task_https" {
  security_group_id = aws_security_group.component["tasks"].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_db_subnet_group" "database" {
  name       = local.name
  subnet_ids = local.subnet_ids
}

resource "aws_db_instance" "database" {
  identifier              = local.name
  engine                  = "postgres"
  engine_version          = "16"
  instance_class          = "db.t4g.micro"
  allocated_storage       = 20
  storage_type            = "gp2"
  storage_encrypted       = true
  db_name                 = "rootbox"
  username                = "rootbox"
  password_wo             = var.database_password
  password_wo_version     = 1
  publicly_accessible     = false
  db_subnet_group_name    = aws_db_subnet_group.database.name
  vpc_security_group_ids  = [aws_security_group.component["database"].id]
  backup_retention_period = 1
  skip_final_snapshot     = true
}

resource "aws_secretsmanager_secret" "connection" {
  name                    = "${local.name}/connection"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "connection" {
  secret_id                = aws_secretsmanager_secret.connection.id
  secret_string_wo         = "postgresql://rootbox:${urlencode(var.database_password)}@${aws_db_instance.database.endpoint}/rootbox?sslmode=require"
  secret_string_wo_version = 1
}

resource "aws_lb" "api" {
  name               = local.name
  internal           = true
  load_balancer_type = "application"
  subnets            = local.subnet_ids
  security_groups    = [aws_security_group.component["load-balancer"].id]
}

resource "aws_lb_target_group" "api" {
  name        = local.name
  port        = 8000
  protocol    = "HTTP"
  vpc_id      = data.aws_vpc.demo.id
  target_type = "ip"

  health_check {
    path     = "/healthz"
    interval = 15
  }
}

resource "aws_lb_listener" "api" {
  load_balancer_arn = aws_lb.api.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
}

resource "aws_apigatewayv2_api" "api" {
  name          = local.name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_vpc_link" "api" {
  name               = local.name
  subnet_ids         = local.subnet_ids
  security_group_ids = [aws_security_group.component["api-link"].id]
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "HTTP_PROXY"
  integration_method     = "ANY"
  integration_uri        = aws_lb_listener.api.arn
  connection_type        = "VPC_LINK"
  connection_id          = aws_apigatewayv2_vpc_link.api.id
  payload_format_version = "1.0"
  request_parameters     = { "overwrite:path" = "$request.path" }
}

resource "aws_apigatewayv2_route" "api" {
  api_id    = aws_apigatewayv2_api.api.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_stage" "api" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    throttling_burst_limit = 600
    throttling_rate_limit  = 600
  }
}

resource "aws_amplify_app" "web" {
  name     = local.name
  platform = "WEB"
}

resource "aws_amplify_branch" "web" {
  app_id            = aws_amplify_app.web.id
  branch_name       = "main"
  stage             = "PRODUCTION"
  enable_auto_build = false
}

resource "aws_cognito_user_pool" "users" {
  name                = local.name
  user_pool_tier      = "LITE"
  deletion_protection = "ACTIVE"

  admin_create_user_config {
    allow_admin_create_user_only = true
  }
}

resource "aws_cognito_user_pool_domain" "users" {
  domain       = local.identifier
  user_pool_id = aws_cognito_user_pool.users.id
}

resource "aws_cognito_user_pool_client" "browser" {
  name                                 = "rootbox-browser"
  user_pool_id                         = aws_cognito_user_pool.users.id
  supported_identity_providers         = ["COGNITO"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid"]
  callback_urls                        = ["${local.web_origin}/"]
  logout_urls                          = ["${local.web_origin}/"]
  prevent_user_existence_errors        = "ENABLED"
  explicit_auth_flows                  = ["ALLOW_REFRESH_TOKEN_AUTH", "ALLOW_USER_SRP_AUTH", "ALLOW_ADMIN_USER_PASSWORD_AUTH"]
}

module "ingestion" {
  source          = "../ingestion"
  region          = var.region
  bucket_name     = "${local.identifier}-uploads"
  name_prefix     = local.name
  frontend_origin = local.web_origin
}

resource "aws_ecs_cluster" "workers" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

data "aws_iam_policy_document" "tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_iam_role" "task" {
  for_each           = toset(["api", "worker", "execution"])
  name               = "${local.name}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.tasks.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.task["execution"].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "read_secret" {
  role = aws_iam_role.task["execution"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = aws_secretsmanager_secret.connection.arn
    }]
  })
}

resource "aws_iam_role_policy" "api" {
  role = aws_iam_role.task["api"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/raw/*" },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/previews/*" },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/exports/*" },
      { Effect = "Allow", Action = "s3:ListBucket", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}" },
    ]
  })
}

resource "aws_iam_role_policy" "worker" {
  role = aws_iam_role.task["worker"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetBucketVersioning", "s3:ListBucket"], Resource = "arn:aws:s3:::${module.ingestion.bucket_name}" },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/raw/*" },
      {
        Effect    = "Allow"
        Action    = "s3:DeleteObject"
        Resource  = "arn:aws:s3:::${module.ingestion.bucket_name}/raw/*"
        Condition = { Null = { "s3:if-match" = "false" } }
      },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/previews/*" },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "arn:aws:s3:::${module.ingestion.bucket_name}/exports/*" },
      {
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:SendMessage"]
        Resource = module.ingestion.queue_arn
      },
    ]
  })
}

resource "terraform_data" "services_ready" {
  input = aws_iam_role.task["execution"].arn
  depends_on = [
    aws_iam_role_policy_attachment.execution, aws_iam_role_policy.read_secret, aws_iam_role_policy.api,
    aws_iam_role_policy.worker, aws_secretsmanager_secret_version.connection, aws_lb_listener.api,
  ]
}

module "services" {
  source                    = "../services"
  region                    = var.region
  cluster_arn               = aws_ecs_cluster.workers.arn
  image                     = var.image
  execution_role_arn        = terraform_data.services_ready.output
  api_task_role_arn         = aws_iam_role.task["api"].arn
  worker_task_role_arn      = aws_iam_role.task["worker"].arn
  private_subnet_ids        = local.subnet_ids
  assign_public_ip          = true
  api_security_group_ids    = [aws_security_group.component["tasks"].id]
  worker_security_group_ids = [aws_security_group.component["tasks"].id]
  api_target_group_arn      = aws_lb_target_group.api.arn
  database_url_secret_arn   = aws_secretsmanager_secret.connection.arn
  bucket_name               = module.ingestion.bucket_name
  queue_url                 = module.ingestion.queue_url
  cognito_issuer            = "https://cognito-idp.${var.region}.amazonaws.com/${aws_cognito_user_pool.users.id}"
  cognito_client_id         = aws_cognito_user_pool_client.browser.id
  frontend_origin           = local.web_origin
  organizer_preview_owner   = var.organizer_preview_owner
  run_migrations_on_start   = true
  reclaim_duplicates        = true
}

module "scaling" {
  source                    = "../autoscaling"
  region                    = var.region
  cluster_name              = aws_ecs_cluster.workers.name
  service_name              = module.services.worker_service_name
  queue_name                = "${local.name}-ingest"
  target_backlog_per_worker = 20
}

output "web_url" { value = local.web_origin }
output "amplify_app" { value = aws_amplify_app.web.id }
output "api_url" { value = aws_apigatewayv2_api.api.api_endpoint }
output "cognito_domain" { value = "${aws_cognito_user_pool_domain.users.domain}.auth.${var.region}.amazoncognito.com" }
output "cognito_pool" { value = aws_cognito_user_pool.users.id }
output "cognito_browser_client" { value = aws_cognito_user_pool_client.browser.id }
output "ecs_cluster" { value = aws_ecs_cluster.workers.name }
output "worker_service" { value = module.services.worker_service_name }
output "upload_queue" { value = module.ingestion.queue_url }
