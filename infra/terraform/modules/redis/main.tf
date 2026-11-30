locals {
  replication_group_id = substr(replace(lower("${var.name_prefix}-redis"), "_", "-"), 0, 40)
}

resource "aws_elasticache_subnet_group" "this" {
  name       = "${local.replication_group_id}-subnets"
  subnet_ids = var.private_subnet_ids

  tags = merge(var.tags, {
    Name = "${local.replication_group_id}-subnets"
  })
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id       = local.replication_group_id
  description                = "Redis replication group for ${var.name_prefix}"
  engine                     = "redis"
  engine_version             = var.engine_version
  node_type                  = var.node_type
  num_cache_clusters         = var.num_cache_clusters
  automatic_failover_enabled = var.automatic_failover_enabled
  port                       = 6379

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = var.auth_token

  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [var.security_group_id]
  snapshot_retention_limit   = var.snapshot_retention_limit
  auto_minor_version_upgrade = true

  tags = merge(var.tags, {
    Name = local.replication_group_id
  })
}
