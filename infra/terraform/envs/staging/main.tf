locals {
  app_url         = "https://${var.app_domain}"
  allowed_origins = [local.app_url]

  common_tags = merge(
    {
      Project     = "orbitdesk"
      Environment = var.environment
      ManagedBy   = "terraform"
    },
    var.tags
  )
}

module "network" {
  source = "../../modules/network"

  name_prefix        = var.name_prefix
  vpc_cidr           = var.vpc_cidr
  single_nat_gateway = var.single_nat_gateway
  tags               = local.common_tags
}

module "rds" {
  source = "../../modules/rds"

  name_prefix             = var.name_prefix
  private_subnet_ids      = module.network.private_subnet_ids
  security_group_id       = module.network.rds_security_group_id
  instance_class          = var.rds_instance_class
  multi_az                = var.rds_multi_az
  backup_retention_period = var.rds_backup_retention_period
  tags                    = local.common_tags
}

module "redis" {
  source = "../../modules/redis"

  name_prefix        = var.name_prefix
  private_subnet_ids = module.network.private_subnet_ids
  security_group_id  = module.network.redis_security_group_id
  node_type          = var.redis_node_type
  tags               = local.common_tags
}

module "storage" {
  source = "../../modules/storage"

  name_prefix     = var.name_prefix
  allowed_origins = local.allowed_origins
  tags            = local.common_tags
}

module "ses" {
  source = "../../modules/ses"

  name_prefix    = var.name_prefix
  ses_from_email = var.ses_from_email
  ses_domain     = var.ses_domain
  tags           = local.common_tags
}

module "ecr" {
  source = "../../modules/ecr"

  name_prefix = var.name_prefix
  tags        = local.common_tags
}

module "ecs_alb" {
  source = "../../modules/ecs-alb"

  name_prefix                 = var.name_prefix
  aws_region                  = var.aws_region
  vpc_id                      = module.network.vpc_id
  public_subnet_ids           = module.network.public_subnet_ids
  private_subnet_ids          = module.network.private_subnet_ids
  alb_security_group_id       = module.network.alb_security_group_id
  ecs_security_group_id       = module.network.ecs_security_group_id
  acm_certificate_arn         = var.acm_certificate_arn
  alb_deletion_protection     = var.alb_deletion_protection
  api_repository_url          = module.ecr.api_repository_url
  web_repository_url          = module.ecr.web_repository_url
  image_tag                   = var.image_tag
  s3_bucket_name              = module.storage.bucket_name
  s3_bucket_arn               = module.storage.bucket_arn
  s3_region                   = var.aws_region
  ses_from_email              = module.ses.from_email
  ses_iam_policy_arn          = module.ses.iam_policy_arn
  database_url_secret_arn     = var.database_url_secret_arn
  redis_url_secret_arn        = var.redis_url_secret_arn
  session_cookie_secret_arn   = var.session_cookie_secret_arn
  app_url                     = local.app_url
  app_env                     = var.environment
  allowed_origins             = local.allowed_origins
  enable_api_docs             = var.enable_api_docs
  log_level                   = var.log_level
  otel_exporter_otlp_endpoint = var.otel_exporter_otlp_endpoint
  enable_execute_command      = var.enable_execute_command
  tags                        = local.common_tags
}
