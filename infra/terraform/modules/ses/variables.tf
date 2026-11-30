variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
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
  description = "Optional custom SES domain identity and DKIM configuration."
  type        = string
  default     = null
}

variable "tags" {
  description = "Additional tags applied to all SES/IAM resources."
  type        = map(string)
  default     = {}
}
