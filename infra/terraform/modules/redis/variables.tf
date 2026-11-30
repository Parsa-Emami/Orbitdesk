variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "private_subnet_ids" {
  description = "List of at least 2 private subnet IDs for the ElastiCache subnet group."
  type        = list(string)

  validation {
    condition     = length(var.private_subnet_ids) >= 2
    error_message = "private_subnet_ids must contain at least 2 subnet IDs."
  }
}

variable "security_group_id" {
  description = "Security group ID for ElastiCache Redis (redis_security_group_id from network module)."
  type        = string
}

variable "engine_version" {
  description = "Redis engine version."
  type        = string
  default     = "7.1"
}

variable "node_type" {
  description = "ElastiCache node type."
  type        = string
  default     = "cache.t4g.micro"
}

variable "num_cache_clusters" {
  description = "Number of cache clusters (nodes) in the replication group."
  type        = number
  default     = 1

  validation {
    condition     = var.num_cache_clusters >= 1
    error_message = "num_cache_clusters must be at least 1."
  }
}

variable "automatic_failover_enabled" {
  description = "Enable automatic failover (requires num_cache_clusters >= 2)."
  type        = bool
  default     = false

  validation {
    condition     = !var.automatic_failover_enabled || var.num_cache_clusters >= 2
    error_message = "automatic_failover_enabled requires num_cache_clusters >= 2."
  }
}

variable "snapshot_retention_limit" {
  description = "Number of days for which ElastiCache retains automatic snapshots."
  type        = number
  default     = 1
}

variable "auth_token" {
  description = "Optional Redis AUTH token for transit-encrypted connections."
  type        = string
  default     = null
  sensitive   = true
}

variable "tags" {
  description = "Additional tags applied to all Redis resources."
  type        = map(string)
  default     = {}
}
