resource "aws_ses_email_identity" "this" {
  email = var.ses_from_email
}

resource "aws_ses_domain_identity" "this" {
  for_each = var.ses_domain != null ? toset([var.ses_domain]) : toset([])

  domain = each.value
}

resource "aws_ses_domain_dkim" "this" {
  for_each = var.ses_domain != null ? toset([var.ses_domain]) : toset([])

  domain = aws_ses_domain_identity.this[each.key].domain
}

data "aws_iam_policy_document" "ses_send" {
  statement {
    sid       = "AllowScopedSesSend"
    effect    = "Allow"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = compact(concat([aws_ses_email_identity.this.arn], [for d in aws_ses_domain_identity.this : d.arn]))

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.ses_from_email]
    }
  }
}

resource "aws_iam_policy" "ses_send" {
  name        = "${var.name_prefix}-ses-send"
  description = "Allow sending emails from ${var.ses_from_email} via SES"
  policy      = data.aws_iam_policy_document.ses_send.json

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-ses-send"
  })
}
