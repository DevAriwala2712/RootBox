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
variable "cluster_arn" { type = string }
variable "image" { type = string }
variable "execution_role_arn" { type = string }
variable "api_task_role_arn" { type = string }
variable "worker_task_role_arn" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "api_security_group_ids" { type = list(string) }
variable "worker_security_group_ids" { type = list(string) }
variable "api_target_group_arn" { type = string }
variable "database_url_secret_arn" { type = string }
variable "bucket_name" { type = string }
variable "queue_url" { type = string }
variable "cognito_issuer" { type = string }
variable "cognito_client_id" { type = string }
variable "frontend_origin" { type = string }
variable "organizer_preview_owner" {
  type    = string
  default = ""
}
variable "assign_public_ip" {
  type    = bool
  default = false
}
variable "run_migrations_on_start" {
  type    = bool
  default = false
}
variable "reclaim_duplicates" {
  type    = bool
  default = false
}
provider "aws" {
  region = var.region
}

locals {
  common_environment = {
    AWS_DEFAULT_REGION = var.region
    ROOTBOX_BUCKET     = var.bucket_name
  }
  services = {
    api = {
      role_arn        = var.api_task_role_arn
      security_groups = var.api_security_group_ids
      command = var.run_migrations_on_start ? [
        "sh", "-c", "python -m backend.migrate && exec python -m uvicorn backend.app:app_from_env --factory --host 0.0.0.0 --port 8000 --timeout-keep-alive 65"
        ] : [
        "python", "-m", "uvicorn", "backend.app:app_from_env", "--factory", "--host", "0.0.0.0", "--port", "8000", "--timeout-keep-alive", "65"
      ]
      ports = [{ containerPort = 8000 }]
      environment = merge(local.common_environment, {
        ROOTBOX_COGNITO_ISSUER          = var.cognito_issuer
        ROOTBOX_COGNITO_CLIENT_ID       = var.cognito_client_id
        ROOTBOX_CORS_ORIGINS            = var.frontend_origin
        ROOTBOX_ORGANIZER_PREVIEW_OWNER = var.organizer_preview_owner
      })
    }
    worker = {
      role_arn        = var.worker_task_role_arn
      security_groups = var.worker_security_group_ids
      command         = ["python", "-m", "backend.worker"]
      ports           = []
      environment = merge(local.common_environment, {
        ROOTBOX_QUEUE_URL          = var.queue_url
        ROOTBOX_RECLAIM_DUPLICATES = var.reclaim_duplicates ? "1" : "0"
      })
    }
  }
}

resource "aws_cloudwatch_log_group" "component" {
  for_each          = local.services
  name              = "/ecs/rootbox/${each.key}"
  retention_in_days = 14
}

resource "aws_ecs_task_definition" "component" {
  for_each                 = local.services
  family                   = "rootbox-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 1024
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = each.value.role_arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name         = each.key
    image        = var.image
    essential    = true
    command      = each.value.command
    portMappings = each.value.ports
    stopTimeout  = 60
    environment  = [for name, value in each.value.environment : { name = name, value = value }]
    secrets      = [{ name = "ROOTBOX_DATABASE_URL", valueFrom = var.database_url_secret_arn }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.component[each.key].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "service"
      }
    }
  }])
}

resource "aws_ecs_service" "component" {
  for_each        = local.services
  name            = "rootbox-${each.key}"
  cluster         = var.cluster_arn
  task_definition = aws_ecs_task_definition.component[each.key].arn
  launch_type     = "FARGATE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  health_check_grace_period_seconds = each.key == "api" ? 90 : null
  desired_count                     = 1

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = each.value.security_groups
    assign_public_ip = var.assign_public_ip
  }

  dynamic "load_balancer" {
    for_each = each.key == "api" ? [var.api_target_group_arn] : []
    content {
      target_group_arn = load_balancer.value
      container_name   = "api"
      container_port   = 8000
    }
  }

  lifecycle {
    ignore_changes = [desired_count]
  }
}

output "worker_service_name" { value = aws_ecs_service.component["worker"].name }
