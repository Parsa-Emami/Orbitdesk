variable "name_prefix" {
  description = "Resource naming prefix (e.g. orbitdesk-staging)."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC."
  type        = string
  default     = "10.0.0.0/16"

  validation {
    condition     = can(cidrnetmask(var.vpc_cidr))
    error_message = "vpc_cidr must be a valid IPv4 CIDR block."
  }
}

variable "availability_zones" {
  description = "Optional explicit list of availability zones. Defaults to the first 2 available AZs."
  type        = list(string)
  default     = []
}

variable "public_subnet_cidrs" {
  description = "Optional override list of public subnet CIDRs. Auto-derived from vpc_cidr when empty."
  type        = list(string)
  default     = []
}

variable "private_subnet_cidrs" {
  description = "Optional override list of private subnet CIDRs. Auto-derived from vpc_cidr when empty."
  type        = list(string)
  default     = []
}

variable "single_nat_gateway" {
  description = "When true, creates 1 EIP and 1 NAT Gateway in public subnet 0 for cost control; when false, creates 1 per AZ."
  type        = bool
  default     = true
}

variable "alb_ingress_cidrs" {
  description = "Allowed ingress CIDR blocks for the Application Load Balancer."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "enable_http_ingress" {
  description = "When true, allows TCP 80 ingress on the ALB security group for HTTP-to-HTTPS redirect."
  type        = bool
  default     = true
}

variable "web_port" {
  description = "Container port for orbitdesk-web."
  type        = number
  default     = 3000
}

variable "api_port" {
  description = "Container port for orbitdesk-api."
  type        = number
  default     = 4000
}

variable "tags" {
  description = "Additional tags applied to all network resources."
  type        = map(string)
  default     = {}
}
