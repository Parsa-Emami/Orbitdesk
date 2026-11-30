variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "aws_region" {
  description = "AWS region for CloudWatch logs and default S3 region."
  type        = string
}

variable "vpc_id" {
  description = "VPC ID from the network module."
  type        = string
}

variable "public_subnet_ids" {
  description = "List of at least 2 public subnet IDs for the Application Load Balancer."
  type        = list(string)

  validation {
    condition     = length(var.public_subnet_ids) >= 2
    error_message = "public_subnet_ids must contain at least 2 subnet IDs."
  }
}

variable "private_subnet_ids" {
  description = "List of at least 2 private subnet IDs for ECS Fargate tasks."
  type        = list(string)

  validation {
    condition     = length(var.private_subnet_ids) >= 2
    error_message = "private_subnet_ids must contain at least 2 subnet IDs."
  }
}

variable "alb_security_group_id" {
  description = "Security group ID for the ALB (alb_security_group_id from network module)."
  type        = string
}

variable "ecs_security_group_id" {
  description = "Security group ID for ECS tasks (ecs_security_group_id from network module)."
  type        = string
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN for the ALB HTTPS listener."
  type        = string
}

variable "enable_http_redirect" {
  description = "Enable HTTP (port 80) to HTTPS (port 443) 301 redirect listener."
  type        = bool
  default     = true
}

variable "alb_deletion_protection" {
  description = "Enable deletion protection on the Application Load Balancer."
  type        = bool
  default     = false
}

variable "api_repository_url" {
  description = "ECR repository URL for orbitdesk-api."
  type        = string
}

variable "web_repository_url" {
  description = "ECR repository URL for orbitdesk-web."
  type        = string
}

variable "image_tag" {
  description = "Immutable container image tag (e.g. git SHA or release tag; 'latest' is forbidden)."
  type        = string

  validation {
    condition     = length(trimspace(var.image_tag)) > 0 && trimspace(var.image_tag) != "latest"
    error_message = "image_tag must be non-empty and must not be 'latest'."
  }
}

variable "s3_bucket_name" {
  description = "S3 attachments bucket name from the storage module."
  type        = string
}

variable "s3_bucket_arn" {
  description = "S3 attachments bucket ARN from the storage module."
  type        = string
}

variable "s3_region" {
  description = "AWS region for S3 attachments; defaults to aws_region when empty."
  type        = string
  default     = ""
  nullable    = false
}

variable "ses_from_email" {
  description = "Verified SES sender email address."
  type        = string
}

variable "ses_iam_policy_arn" {
  description = "Scoped SES send IAM policy ARN from the ses module."
  type        = string
}

variable "database_url_secret_arn" {
  description = "AWS Secrets Manager ARN containing DATABASE_URL."
  type        = string
}

variable "redis_url_secret_arn" {
  description = "AWS Secrets Manager ARN containing REDIS_URL."
  type        = string
}

variable "session_cookie_secret_arn" {
  description = "AWS Secrets Manager ARN containing SESSION_COOKIE_SECRET."
  type        = string
}

variable "app_url" {
  description = "Canonical public HTTPS URL for Orbitdesk (e.g. https://staging.example.com)."
  type        = string
}

variable "app_env" {
  description = "Runtime environment label exposed via NEXT_PUBLIC_APP_ENV."
  type        = string
  default     = "staging"
}

variable "allowed_origins" {
  description = "Allowed Origin URLs for CSRF verification; defaults to [var.app_url] when empty."
  type        = list(string)
  default     = []
  nullable    = false
}

variable "internal_api_origin" {
  description = "Internal API origin for Next.js /api/* proxy rewrites; defaults to var.app_url when empty."
  type        = string
  default     = ""
  nullable    = false
}

variable "web_port" {
  description = "Container port for orbitdesk-web."
  type        = number
  default     = 3000
}

variable "api_port" {
  description = "Container port for orbitdesk-api."
  type        = number
  default     = 4000
}

variable "session_cookie_name" {
  description = "Opaque session cookie name."
  type        = string
  default     = "__Host-orbitdesk_session"
}

variable "session_ttl_hours" {
  description = "Session expiration window in hours."
  type        = number
  default     = 168
}

variable "enable_api_docs" {
  description = "Enable Scalar OpenAPI UI at /api/docs."
  type        = bool
  default     = false
}

variable "log_level" {
  description = "Structured JSON logger level."
  type        = string
  default     = "info"
}

variable "otel_exporter_otlp_endpoint" {
  description = "Optional OTLP/HTTP collector endpoint; omitted from container environment when empty or null."
  type        = string
  default     = ""
  nullable    = false
}

variable "container_insights" {
  description = "Enable CloudWatch Container Insights on the ECS cluster."
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "CloudWatch log retention in days for ECS task logs."
  type        = number
  default     = 30
}

variable "enable_execute_command" {
  description = "Enable ECS Exec (SSM) on Fargate services and attach required SSM permissions to task role."
  type        = bool
  default     = false
}

variable "web_cpu" {
  description = "CPU units for the web Fargate task."
  type        = number
  default     = 256
}

variable "web_memory" {
  description = "Memory (MiB) for the web Fargate task."
  type        = number
  default     = 512
}

variable "web_desired_count" {
  description = "Desired task count for the web ECS service."
  type        = number
  default     = 1
}

variable "api_cpu" {
  description = "CPU units for the api Fargate task."
  type        = number
  default     = 512
}

variable "api_memory" {
  description = "Memory (MiB) for the api Fargate task."
  type        = number
  default     = 1024
}

variable "api_desired_count" {
  description = "Desired task count for the api ECS service."
  type        = number
  default     = 1
}

variable "worker_cpu" {
  description = "CPU units for the worker Fargate task."
  type        = number
  default     = 256
}

variable "worker_memory" {
  description = "Memory (MiB) for the worker Fargate task."
  type        = number
  default     = 512
}

variable "worker_desired_count" {
  description = "Desired task count for the worker ECS service."
  type        = number
  default     = 1
}

variable "migrate_cpu" {
  description = "CPU units for the one-off migrate Fargate task."
  type        = number
  default     = 256
}

variable "migrate_memory" {
  description = "Memory (MiB) for the one-off migrate Fargate task."
  type        = number
  default     = 512
}

variable "tags" {
  description = "Additional tags applied to all ECS and ALB resources."
  type        = map(string)
  default     = {}
}
