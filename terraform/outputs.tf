output "service_url" {
  description = "서비스 주소(https)"
  value       = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "ecs_service" {
  description = "ECS 서비스 이름(클러스터 이름과 같다)"
  value       = aws_ecs_service.app.name
}

output "target_group_arn" {
  description = "ALB 타깃 그룹 ARN"
  value       = aws_lb_target_group.app.arn
}

output "db_identifier" {
  description = "RDS 식별자"
  value       = aws_db_instance.main.identifier
}

output "redis_group_id" {
  description = "ElastiCache 복제 그룹 ID"
  value       = aws_elasticache_replication_group.main.id
}

output "admin_secret_arn" {
  description = "관리자 토큰 시크릿 ARN(값이 아니라 위치만)"
  value       = aws_secretsmanager_secret.app["admin-token"].arn
}

output "alb_logs_bucket" {
  description = "ALB 접근 로그 버킷"
  value       = aws_s3_bucket.alb_logs.id
}

output "flow_log_group" {
  description = "VPC 흐름 로그 그룹"
  value       = aws_cloudwatch_log_group.flow.name
}

output "dashboard_url" {
  description = "CloudWatch 대시보드"
  value       = "https://${var.region}.console.aws.amazon.com/cloudwatch/home?region=${var.region}#dashboards:name=${aws_cloudwatch_dashboard.main.dashboard_name}"
}
