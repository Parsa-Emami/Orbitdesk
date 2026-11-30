variable "aws_region" {
  description = "AWS region for staging infrastructure."
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Deployment environment name."
  type        = string
  default     = "staging"
}

variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
  default     = "orbitdesk-staging"
}

variable "app_domain" {
  description = "Public domain name for staging without scheme prefix (e.g. staging.example.com)."
  type        = string

  validation {
    condition     = length(trimspace(var.app_domain)) > 0 && !can(regex("^https?://", trimspace(var.app_domain)))
    error_message = "app_domain must be non-empty and must not include an http:// or https:// scheme prefix."
  }
}

variable "ses_from_email" {
  description = "Verified sender email address for SES outbound mail."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.ses_from_email))
    error_message = "ses_from_email must be a valid email address."
  }
}

variable "ses_domain" {
  description = "Optional custom SES domain identity for DKIM configuration."
  type        = string
  default     = null
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN in var.aws_region for the ALB HTTPS listener."
  type        = string

  validation {
    condition     = length(trimspace(var.acm_certificate_arn)) > 0
    error_message = "acm_certificate_arn must be non-empty."
  }
}

variable "image_tag" {
  description = "Immutable container image tag (e.g. sha-0000000; 'latest' is forbidden)."
  type        = string

  validation {
    condition     = length(trimspace(var.image_tag)) > 0 && trimspace(var.image_tag) != "latest"
    error_message = "image_tag must be non-empty and must not be 'latest'."
  }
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

variable "otel_exporter_otlp_endpoint" {
  description = "Optional OTLP/HTTP collector endpoint; omitted from container environment when empty."
  type        = string
  default     = ""
  nullable    = false
}

variable "vpc_cidr" {
  description = "CIDR block for the staging VPC."
  type        = string
  default     = "10.0.0.0/16"
}

variable "single_nat_gateway" {
  description = "Use a single NAT Gateway for staging cost control."
  type        = bool
  default     = true
}

variable "rds_instance_class" {
  description = "RDS PostgreSQL instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "rds_multi_az" {
  description = "Enable Multi-AZ deployment for RDS PostgreSQL."
  type        = bool
  default     = false
}

variable "rds_backup_retention_period" {
  description = "Number of days to retain automated RDS backups (minimum 7 for PITR)."
  type        = number
  default     = 7
}

variable "redis_node_type" {
  description = "ElastiCache Redis node type."
  type        = string
  default     = "cache.t4g.micro"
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

variable "enable_execute_command" {
  description = "Enable ECS Exec (SSM) on Fargate services."
  type        = bool
  default     = false
}

variable "alb_deletion_protection" {
  description = "Enable deletion protection on the Application Load Balancer."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Additional tags applied to all staging resources."
  type        = map(string)
  default     = {}
}
