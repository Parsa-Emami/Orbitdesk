output "alb_dns_name" {
  description = "DNS name of the staging Application Load Balancer."
  value       = module.ecs_alb.alb_dns_name
}

output "alb_zone_id" {
  description = "Canonical hosted zone ID of the staging Application Load Balancer."
  value       = module.ecs_alb.alb_zone_id
}

output "app_url" {
  description = "Canonical public HTTPS URL for staging."
  value       = local.app_url
}

output "api_repository_url" {
  description = "ECR repository URL for orbitdesk-api."
  value       = module.ecr.api_repository_url
}

output "web_repository_url" {
  description = "ECR repository URL for orbitdesk-web."
  value       = module.ecr.web_repository_url
}

output "ecs_cluster_name" {
  description = "Name of the staging ECS cluster."
  value       = module.ecs_alb.ecs_cluster_name
}

output "web_service_name" {
  description = "Name of the web ECS service."
  value       = module.ecs_alb.web_service_name
}

output "api_service_name" {
  description = "Name of the api ECS service."
  value       = module.ecs_alb.api_service_name
}

output "worker_service_name" {
  description = "Name of the worker ECS service."
  value       = module.ecs_alb.worker_service_name
}

output "migrate_task_definition_arn" {
  description = "ARN of the one-off migrate ECS task definition."
  value       = module.ecs_alb.migrate_task_definition_arn
}

output "rds_endpoint" {
  description = "RDS PostgreSQL connection endpoint (host:port)."
  value       = module.rds.endpoint
}

output "redis_primary_endpoint" {
  description = "ElastiCache Redis primary node endpoint address."
  value       = module.redis.primary_endpoint_address
}

output "attachments_bucket_name" {
  description = "Name of the S3 attachments bucket."
  value       = module.storage.bucket_name
}

output "ses_dkim_tokens" {
  description = "SES DKIM verification tokens when ses_domain is configured."
  value       = module.ses.dkim_tokens
}
