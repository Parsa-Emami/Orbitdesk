output "repository_urls" {
  description = "Map of repository names to ECR repository URLs."
  value       = { for k, r in aws_ecr_repository.this : k => r.repository_url }
}

output "repository_arns" {
  description = "Map of repository names to ECR repository ARNs."
  value       = { for k, r in aws_ecr_repository.this : k => r.arn }
}

output "api_repository_url" {
  description = "ECR repository URL for orbitdesk-api, if present."
  value       = try(aws_ecr_repository.this["orbitdesk-api"].repository_url, null)
}

output "web_repository_url" {
  description = "ECR repository URL for orbitdesk-web, if present."
  value       = try(aws_ecr_repository.this["orbitdesk-web"].repository_url, null)
}
