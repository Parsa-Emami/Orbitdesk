variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "repository_names" {
  description = "List of ECR repository names to create."
  type        = list(string)
  default     = ["orbitdesk-api", "orbitdesk-web"]
}

variable "repository_prefix" {
  description = "Optional repository namespace prefix when multiple environments share an AWS account."
  type        = string
  default     = ""
}

variable "max_image_count" {
  description = "Maximum number of tagged/any images to retain per repository."
  type        = number
  default     = 30

  validation {
    condition     = var.max_image_count >= 5
    error_message = "max_image_count must be at least 5."
  }
}

variable "untagged_image_expiry_days" {
  description = "Number of days after which untagged images expire."
  type        = number
  default     = 7

  validation {
    condition     = var.untagged_image_expiry_days >= 1
    error_message = "untagged_image_expiry_days must be at least 1."
  }
}

variable "force_delete" {
  description = "Allow deleting repositories that still contain images."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Additional tags applied to all ECR resources."
  type        = map(string)
  default     = {}
}
