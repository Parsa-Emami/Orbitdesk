locals {
  effective_s3_region           = trimspace(try(coalesce(var.s3_region, ""), "")) != "" ? trimspace(var.s3_region) : var.aws_region
  effective_allowed_origins     = join(",", length(coalesce(var.allowed_origins, [])) > 0 ? var.allowed_origins : [var.app_url])
  effective_internal_api_origin = trimspace(try(coalesce(var.internal_api_origin, ""), "")) != "" ? trimspace(var.internal_api_origin) : var.app_url

  otel_env = trimspace(try(coalesce(var.otel_exporter_otlp_endpoint, ""), "")) != "" ? [
    {
      name  = "OTEL_EXPORTER_OTLP_ENDPOINT"
      value = trimspace(var.otel_exporter_otlp_endpoint)
    }
  ] : []

  api_secrets = [
    {
      name      = "DATABASE_URL"
      valueFrom = var.database_url_secret_arn
    },
    {
      name      = "REDIS_URL"
      valueFrom = var.redis_url_secret_arn
    },
    {
      name      = "SESSION_COOKIE_SECRET"
      valueFrom = var.session_cookie_secret_arn
    },
  ]

  api_shared_environment = [
    { name = "NODE_ENV", value = "production" },
    { name = "API_PORT", value = tostring(var.api_port) },
    { name = "ALLOWED_ORIGINS", value = local.effective_allowed_origins },
    { name = "SESSION_COOKIE_NAME", value = var.session_cookie_name },
    { name = "SESSION_TTL_HOURS", value = tostring(var.session_ttl_hours) },
    { name = "STORAGE_DRIVER", value = "s3" },
    { name = "S3_BUCKET_NAME", value = var.s3_bucket_name },
    { name = "S3_REGION", value = local.effective_s3_region },
    { name = "S3_FORCE_PATH_STYLE", value = "false" },
    { name = "EMAIL_TRANSPORT", value = "ses" },
    { name = "SES_FROM_EMAIL", value = var.ses_from_email },
    { name = "ENABLE_API_DOCS", value = tostring(var.enable_api_docs) },
    { name = "LOG_LEVEL", value = var.log_level },
  ]
}

resource "aws_ecs_cluster" "this" {
  name = "${var.name_prefix}-cluster"

  setting {
    name  = "containerInsights"
    value = var.container_insights ? "enabled" : "disabled"
  }

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-cluster"
  })
}

resource "aws_cloudwatch_log_group" "this" {
  for_each = toset(["web", "api", "worker", "migrate"])

  name              = "/ecs/${var.name_prefix}/${each.key}"
  retention_in_days = var.log_retention_days

  tags = merge(var.tags, {
    Name = "/ecs/${var.name_prefix}/${each.key}"
  })
}

# -----------------------------------------------------------------------------
# Task Definitions
# -----------------------------------------------------------------------------

resource "aws_ecs_task_definition" "web" {
  family                   = "${var.name_prefix}-web"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = tostring(var.web_cpu)
  memory                   = tostring(var.web_memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task["web"].arn

  container_definitions = jsonencode([
    {
      name      = "web"
      image     = "${var.web_repository_url}:${var.image_tag}"
      essential = true
      portMappings = [
        {
          containerPort = var.web_port
          protocol      = "tcp"
        }
      ]
      environment = concat([
        { name = "NODE_ENV", value = "production" },
        { name = "PORT", value = tostring(var.web_port) },
        { name = "HOSTNAME", value = "0.0.0.0" },
        { name = "INTERNAL_API_ORIGIN", value = local.effective_internal_api_origin },
        { name = "STORAGE_DRIVER", value = "s3" },
        { name = "S3_BUCKET_NAME", value = var.s3_bucket_name },
        { name = "S3_REGION", value = local.effective_s3_region },
        { name = "NEXT_PUBLIC_APP_URL", value = var.app_url },
        { name = "NEXT_PUBLIC_APP_ENV", value = var.app_env },
        { name = "OTEL_SERVICE_NAME", value = "orbitdesk-web" },
      ], local.otel_env)
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this["web"].name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    }
  ])

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-web"
  })
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${var.name_prefix}-api"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = tostring(var.api_cpu)
  memory                   = tostring(var.api_memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task["api"].arn

  container_definitions = jsonencode([
    {
      name      = "api"
      image     = "${var.api_repository_url}:${var.image_tag}"
      essential = true
      portMappings = [
        {
          containerPort = var.api_port
          protocol      = "tcp"
        }
      ]
      environment = concat(
        local.api_shared_environment,
        [
          { name = "OTEL_SERVICE_NAME", value = "orbitdesk-api" },
          { name = "TRUST_PROXY_HOPS", value = "1" },
        ],
        local.otel_env,
      )
      secrets = local.api_secrets
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this["api"].name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    }
  ])

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-api"
  })
}

resource "aws_ecs_task_definition" "worker" {
  family                   = "${var.name_prefix}-worker"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = tostring(var.worker_cpu)
  memory                   = tostring(var.worker_memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task["worker"].arn

  container_definitions = jsonencode([
    {
      name      = "worker"
      image     = "${var.api_repository_url}:${var.image_tag}"
      essential = true
      command   = ["tsx", "apps/api/src/worker.ts"]
      environment = concat(
        local.api_shared_environment,
        [{ name = "OTEL_SERVICE_NAME", value = "orbitdesk-worker" }],
        local.otel_env,
      )
      secrets = local.api_secrets
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this["worker"].name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    }
  ])

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-worker"
  })
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = "${var.name_prefix}-migrate"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = tostring(var.migrate_cpu)
  memory                   = tostring(var.migrate_memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task["migrate"].arn

  container_definitions = jsonencode([
    {
      name      = "migrate"
      image     = "${var.api_repository_url}:${var.image_tag}"
      essential = true
      command   = ["npm", "run", "db:migrate", "--workspace=@orbitdesk/api"]
      environment = [
        { name = "NODE_ENV", value = "production" },
        { name = "LOG_LEVEL", value = var.log_level },
      ]
      secrets = local.api_secrets
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this["migrate"].name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    }
  ])

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-migrate"
  })
}

# -----------------------------------------------------------------------------
# ECS Services
# -----------------------------------------------------------------------------

resource "aws_ecs_service" "web" {
  name                   = "${var.name_prefix}-web"
  cluster                = aws_ecs_cluster.this.id
  task_definition        = aws_ecs_task_definition.web.arn
  desired_count          = var.web_desired_count
  launch_type            = "FARGATE"
  enable_execute_command = var.enable_execute_command
  propagate_tags         = "SERVICE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [var.ecs_security_group_id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.web.arn
    container_name   = "web"
    container_port   = var.web_port
  }

  depends_on = [aws_lb_listener.https]

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-web"
  })
}

resource "aws_ecs_service" "api" {
  name                   = "${var.name_prefix}-api"
  cluster                = aws_ecs_cluster.this.id
  task_definition        = aws_ecs_task_definition.api.arn
  desired_count          = var.api_desired_count
  launch_type            = "FARGATE"
  enable_execute_command = var.enable_execute_command
  propagate_tags         = "SERVICE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [var.ecs_security_group_id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = var.api_port
  }

  depends_on = [aws_lb_listener_rule.api]

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-api"
  })
}

resource "aws_ecs_service" "worker" {
  name                   = "${var.name_prefix}-worker"
  cluster                = aws_ecs_cluster.this.id
  task_definition        = aws_ecs_task_definition.worker.arn
  desired_count          = var.worker_desired_count
  launch_type            = "FARGATE"
  enable_execute_command = var.enable_execute_command
  propagate_tags         = "SERVICE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [var.ecs_security_group_id]
    assign_public_ip = false
  }

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-worker"
  })
}
