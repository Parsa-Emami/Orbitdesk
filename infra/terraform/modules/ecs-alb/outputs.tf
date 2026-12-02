output "alb_arn" {
  description = "ARN of the Application Load Balancer."
  value       = aws_lb.this.arn
}

output "alb_dns_name" {
  description = "DNS name of the Application Load Balancer."
  value       = aws_lb.this.dns_name
}

output "alb_zone_id" {
  description = "Canonical hosted zone ID of the Application Load Balancer."
  value       = aws_lb.this.zone_id
}

output "https_listener_arn" {
  description = "ARN of the ALB HTTPS listener."
  value       = aws_lb_listener.https.arn
}

output "web_target_group_arn" {
  description = "ARN of the orbitdesk-web ALB target group."
  value       = aws_lb_target_group.web.arn
}

output "api_target_group_arn" {
  description = "ARN of the orbitdesk-api ALB target group."
  value       = aws_lb_target_group.api.arn
}

output "ecs_cluster_id" {
  description = "ID of the ECS cluster."
  value       = aws_ecs_cluster.this.id
}

output "ecs_cluster_name" {
  description = "Name of the ECS cluster."
  value       = aws_ecs_cluster.this.name
}

output "ecs_cluster_arn" {
  description = "ARN of the ECS cluster."
  value       = aws_ecs_cluster.this.arn
}

output "web_service_name" {
  description = "Name of the web ECS service."
  value       = aws_ecs_service.web.name
}

output "api_service_name" {
  description = "Name of the api ECS service."
  value       = aws_ecs_service.api.name
}

output "worker_service_name" {
  description = "Name of the worker ECS service."
  value       = aws_ecs_service.worker.name
}

output "web_task_definition_arn" {
  description = "ARN of the web ECS task definition."
  value       = aws_ecs_task_definition.web.arn
}

output "api_task_definition_arn" {
  description = "ARN of the api ECS task definition."
  value       = aws_ecs_task_definition.api.arn
}

output "worker_task_definition_arn" {
  description = "ARN of the worker ECS task definition."
  value       = aws_ecs_task_definition.worker.arn
}

output "migrate_task_definition_arn" {
  description = "ARN of the one-off migrate ECS task definition."
  value       = aws_ecs_task_definition.migrate.arn
}

output "execution_role_arn" {
  description = "ARN of the ECS task execution IAM role."
  value       = aws_iam_role.execution.arn
}

output "task_role_arns" {
  description = "Map of service keys to ECS application task IAM role ARNs."
  value       = { for k, role in aws_iam_role.task : k => role.arn }
}

output "log_group_names" {
  description = "Map of service keys to CloudWatch Log Group names."
  value       = { for k, lg in aws_cloudwatch_log_group.this : k => lg.name }
}
