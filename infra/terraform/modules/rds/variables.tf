variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "private_subnet_ids" {
  description = "List of at least 2 private subnet IDs for the DB subnet group."
  type        = list(string)

  validation {
    condition     = length(var.private_subnet_ids) >= 2
    error_message = "private_subnet_ids must contain at least 2 subnet IDs."
  }
}

variable "security_group_id" {
  description = "Security group ID for RDS PostgreSQL (rds_security_group_id from network module)."
  type        = string
}

variable "db_name" {
  description = "Initial database name."
  type        = string
  default     = "orbitdesk"
}

variable "master_username" {
  description = "Master database username."
  type        = string
  default     = "orbitdesk"
}

variable "master_password" {
  description = "Optional master password. When null, RDS manages the password via AWS Secrets Manager."
  type        = string
  default     = null
  sensitive   = true
}

variable "engine_version" {
  description = "PostgreSQL engine version."
  type        = string
  default     = "16"
}

variable "instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "allocated_storage" {
  description = "Initial allocated storage in GiB."
  type        = number
  default     = 20
}

variable "max_allocated_storage" {
  description = "Upper limit for storage autoscaling in GiB."
  type        = number
  default     = 100
}

variable "backup_retention_period" {
  description = "Number of days to retain automated backups (minimum 7 for PITR)."
  type        = number
  default     = 7

  validation {
    condition     = var.backup_retention_period >= 7
    error_message = "backup_retention_period must be at least 7 days for PITR support."
  }
}

variable "multi_az" {
  description = "Enable Multi-AZ deployment for high availability."
  type        = bool
  default     = false
}

variable "deletion_protection" {
  description = "Enable deletion protection on the DB instance."
  type        = bool
  default     = false
}

variable "skip_final_snapshot" {
  description = "Skip final snapshot on DB instance deletion."
  type        = bool
  default     = true
}

variable "final_snapshot_identifier" {
  description = "Identifier for the final snapshot when skip_final_snapshot is false."
  type        = string
  default     = null
}

variable "tags" {
  description = "Additional tags applied to all RDS resources."
  type        = map(string)
  default     = {}
}
