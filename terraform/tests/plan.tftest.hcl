# 가짜 AWS로 전체 구성을 만들어 보고 중요한 값이 의도대로 나오는지 본다. AWS에는 연결하지 않는다.
# 실행: terraform test
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["ap-southeast-2a", "ap-southeast-2b", "ap-southeast-2c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_data "aws_ecr_repository" {
    defaults = { repository_url = "123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/onmark" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-southeast-2:123456789012:loadbalancer/app/onmark-alb/0123456789abcdef" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-southeast-2:123456789012:targetgroup/onmark-app/0123456789abcdef" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-southeast-2:123456789012:onmark-alerts" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-southeast-2:123456789012:log-group:mock" }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = { arn = "arn:aws:secretsmanager:ap-southeast-2:123456789012:secret:mock" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:ap-southeast-2:123456789012:task-definition/onmark:1" }
  }
}

variables {
  image_tag = "0123456789abcdef0123456789abcdef01234567"
}

run "default" {
  assert {
    condition     = one([for o in aws_cloudfront_distribution.main.origin : o.vpc_origin_config[0].origin_keepalive_timeout if o.origin_id == "alb"]) < aws_lb.main.idle_timeout
    error_message = "CloudFront가 연결을 잡아 두는 시간은 ALB가 닫는 시간보다 짧아야 한다(같으면 502)"
  }
  assert {
    condition     = jsondecode(aws_ecs_task_definition.app.container_definitions)[0].readonlyRootFilesystem
    error_message = "평소에는 컨테이너가 읽기 전용이어야 한다"
  }
  assert {
    condition     = toset([for s in jsondecode(aws_ecs_task_definition.app.container_definitions)[0].secrets : s.name]) == toset(["ADMIN_TOKEN", "DB_PASSWORD", "PIN_SECRET"])
    error_message = "비밀값 세 개는 secrets로 들어가야 한다"
  }
  assert {
    condition     = alltrue([for e in jsondecode(aws_ecs_task_definition.app.container_definitions)[0].environment : e.value == tostring(e.value)])
    error_message = "환경변수는 모두 글자여야 한다"
  }
  assert {
    condition     = aws_lb.main.internal && toset(aws_lb.main.subnets) == toset(aws_subnet.app[*].id)
    error_message = "로드밸런서는 앱 서브넷 안에만 있어야 한다"
  }
  assert {
    condition     = !aws_ecs_service.app.enable_execute_command && length(aws_iam_role_policy.task_chaos) == 0
    error_message = "원격 명령은 장애 시험 때만 켠다"
  }
  assert {
    condition     = aws_cloudwatch_log_group.db.name == "/aws/rds/instance/${aws_db_instance.main.identifier}/postgresql" && aws_cloudwatch_log_group.db.retention_in_days > 0
    error_message = "DB 로그 그룹은 RDS가 쓰는 이름이어야 하고 보존 기간이 있어야 한다"
  }
  # 배포 중(컨테이너 두 배)에도 DB 연결 한도를 넘지 않는다. 기본 db.t4g.small보다 작은 micro(약 80개)로 줄여도 넘지 않게 잡는다.
  assert {
    condition     = var.task_max * 2 * var.db_pool <= 80
    error_message = "배포 중 DB 연결이 한도를 넘을 수 있다"
  }
}

run "chaos" {
  variables {
    chaos_exec = true
  }
  assert {
    condition     = aws_ecs_service.app.enable_execute_command && !jsondecode(aws_ecs_task_definition.app.container_definitions)[0].readonlyRootFilesystem
    error_message = "원격 명령은 읽기 전용 컨테이너에서 쓸 수 없다"
  }
}

run "short_tag_rejected" {
  command = plan
  variables {
    image_tag = "latest"
  }
  expect_failures = [var.image_tag]
}
