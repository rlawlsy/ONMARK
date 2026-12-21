# ---------- RDS PostgreSQL (Multi-AZ) ----------
resource "aws_db_subnet_group" "main" {
  name       = "${local.name}-db"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_db_parameter_group" "pg" {
  name   = "${local.name}-pg16"
  family = "postgres16"

  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot" # AWS가 알려 주는 값과 맞춰 plan에 가짜 차이가 나지 않게 한다
  }

  parameter {
    name  = "log_connections"
    value = "1"
  }

  parameter {
    name  = "log_disconnections"
    value = "1"
  }
}

# RDS가 로그 그룹을 스스로 만들면 보존 기간이 없고 destroy 뒤에도 남는다. 먼저 만들어 둔다.
resource "aws_cloudwatch_log_group" "db" {
  name              = "/aws/rds/instance/${local.name}-db/postgresql"
  retention_in_days = var.log_retention_days
}

resource "aws_db_instance" "main" {
  depends_on = [aws_cloudwatch_log_group.db]

  identifier     = "${local.name}-db"
  engine         = "postgres"
  engine_version = "16"
  instance_class = var.db_instance_class

  db_name             = "onmark"
  username            = "onmark_admin"
  password_wo         = ephemeral.aws_secretsmanager_secret_version.db.secret_string
  password_wo_version = var.secret_versions["db"]

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  multi_az               = var.db_multi_az
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.pg.name

  backup_retention_period = var.db_backup_retention_days
  backup_window           = "18:00-18:30" # UTC, KST 03:00
  maintenance_window      = "sun:19:00-sun:19:30"
  copy_tags_to_snapshot   = true

  enabled_cloudwatch_logs_exports     = ["postgresql"]
  iam_database_authentication_enabled = true
  auto_minor_version_upgrade          = true

  # 시험할 때만 켜고 지우므로 삭제 보호와 최종 스냅샷을 끈다. 계속 운영할 때는 켠다.
  #trivy:ignore:AWS-0177
  deletion_protection = var.db_deletion_protection
  skip_final_snapshot = true
  apply_immediately   = true
}

# ---------- ElastiCache Redis (기본 + 복제본, 자동 페일오버) ----------
resource "aws_elasticache_subnet_group" "main" {
  name       = "${local.name}-redis"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${local.name}-redis"
  description          = "Onmark cache and seat gate"
  engine               = "redis"
  engine_version       = "7.1"
  node_type            = var.redis_node_type
  port                 = 6379

  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true

  subnet_group_name  = aws_elasticache_subnet_group.main.name
  security_group_ids = [aws_security_group.redis.id]

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true

  snapshot_retention_limit = 1
  snapshot_window          = "17:00-18:00"
  apply_immediately        = true
}
