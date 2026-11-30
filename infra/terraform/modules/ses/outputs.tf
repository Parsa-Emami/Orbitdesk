output "iam_policy_arn" {
  description = "Scoped IAM policy ARN allowing ses:SendEmail and ses:SendRawEmail from the verified sender."
  value       = aws_iam_policy.ses_send.arn
}

output "email_identity_arn" {
  description = "ARN of the SES email identity."
  value       = aws_ses_email_identity.this.arn
}

output "from_email" {
  description = "Verified SES sender email address."
  value       = aws_ses_email_identity.this.email
}

output "domain_identity_arn" {
  description = "ARN of the optional SES domain identity, or null if unset."
  value       = var.ses_domain != null ? aws_ses_domain_identity.this[var.ses_domain].arn : null
}

output "dkim_tokens" {
  description = "DKIM verification tokens when ses_domain is set, or an empty list."
  value       = var.ses_domain != null ? aws_ses_domain_dkim.this[var.ses_domain].dkim_tokens : []
}
