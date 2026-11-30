variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "bucket_name" {
  description = "Optional explicit S3 bucket name. When null, uses a prefix derived from name_prefix for global uniqueness."
  type        = string
  default     = null
}

variable "allowed_origins" {
  description = "Exact browser origins allowed for presigned PUT CORS uploads (no wildcard *)."
  type        = list(string)

  validation {
    condition     = length(var.allowed_origins) > 0 && alltrue([for o in var.allowed_origins : !can(regex("\\*", o)) && can(regex("^https?://", o))])
    error_message = "allowed_origins must be non-empty, start with http:// or https://, and must not contain wildcards (*)."
  }
}

variable "force_destroy" {
  description = "Allow deleting non-empty bucket in ephemeral environments when explicitly enabled."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Additional tags applied to all storage resources."
  type        = map(string)
  default     = {}
}
