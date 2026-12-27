# 앱은 ECS Fargate에서 컨테이너로 돈다. 서버를 직접 관리하지 않고 "이 이미지를 몇 개 켜 둘지"만 정한다.

data "aws_ecr_repository" "app" {
  name = var.project # bootstrap/에서 만든다
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/${local.name}/app"
  retention_in_days = var.log_retention_days
}

resource "aws_ecs_cluster" "main" {
  name = local.name
}

locals {
  container_env = {
    DB_HOST       = aws_db_instance.main.address
    DB_USER       = aws_db_instance.main.username
    DB_NAME       = aws_db_instance.main.db_name
    DB_POOL       = var.db_pool
    REDIS_URL     = "rediss://${aws_elasticache_replication_group.main.primary_endpoint_address}:6379"
    CACHE_ENABLED = var.cache_enabled
    REDIS_GATE    = var.redis_gate
  }
  container_secrets = {
    DB_PASSWORD = aws_secretsmanager_secret.app["db"].arn
    ADMIN_TOKEN = aws_secretsmanager_secret.app["admin-token"].arn
    PIN_SECRET  = aws_secretsmanager_secret.app["pin"].arn
  }
}

resource "aws_ecs_task_definition" "app" {
  family                   = local.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.exec.arn
  task_role_arn            = aws_iam_role.task.arn
  skip_destroy             = true # 설정을 바꿔도 예전 버전을 남겨 되돌릴 수 있게 한다.

  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name                   = "app"
    image                  = "${data.aws_ecr_repository.app.repository_url}:${var.image_tag}"
    essential              = true
    portMappings           = [{ containerPort = 8080, hostPort = 8080, protocol = "tcp" }]
    environment            = [for k, v in local.container_env : { name = k, value = tostring(v) }]
    secrets                = [for k, arn in local.container_secrets : { name = k, valueFrom = arn }]
    readonlyRootFilesystem = !var.chaos_exec # 원격 명령(장애 시험용)은 파일을 써야 해서 둘을 같이 켤 수 없다.
    linuxParameters        = { initProcessEnabled = true, capabilities = { add = [], drop = var.chaos_exec ? [] : ["ALL"] } }
    ulimits                = [{ name = "nofile", softLimit = 65536, hardLimit = 65536 }]
    stopTimeout            = 30
    mountPoints            = [] # 아래 셋은 AWS가 채우는 기본값. 적어 두지 않으면 plan마다 차이로 나온다
    volumesFrom            = []
    systemControls         = []
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "app"
      }
    }
  }])
}

resource "aws_ecs_service" "app" {
  name                   = local.name
  cluster                = aws_ecs_cluster.main.id
  task_definition        = aws_ecs_task_definition.app.arn
  desired_count          = var.task_min
  launch_type            = "FARGATE"
  enable_execute_command = var.chaos_exec
  wait_for_steady_state  = true

  # 새 컨테이너가 정상으로 확인된 뒤에 옛것을 내린다. 배포 중에도 항상 task_min개 이상이 요청을 받는다.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = 90 # 0.5 vCPU에서 앱이 켜지는 데 15~30초 걸린다. 짧으면 켜지는 중인 컨테이너를 고장으로 보고 없앤다

  # 자동 되돌리기 1: 새 버전이 켜지지 않거나 헬스 체크를 통과하지 못하면 마지막으로 성공한 버전으로 돌아간다.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  # 자동 되돌리기 2: 켜지기는 했는데 오류(5xx)를 내면 돌아간다.
  alarms {
    enable      = true
    rollback    = true
    alarm_names = [aws_cloudwatch_metric_alarm.alb_5xx_rate.alarm_name]
  }

  network_configuration {
    subnets          = aws_subnet.app[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = "app"
    container_port   = 8080
  }

  # 버전은 배포(scripts/deploy.sh)가, 개수는 자동 확장이 바꾼다. Terraform이 옛 값으로 되돌리지 않게 한다.
  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }

  # 이미지와 비밀값을 받으려면 바깥으로 나가는 길과 값이 먼저 있어야 한다.
  depends_on = [
    aws_lb_listener.http, aws_route_table_association.app, aws_nat_gateway.main,
    aws_secretsmanager_secret_version.app, aws_iam_role_policy.exec, aws_vpc_security_group_egress_rule.app_https,
  ]
}

# ---------- 자동 확장 ----------
# CPU를 보고 늘리는 데는 몇 분이 걸려 오픈 순간의 몰림에는 맞출 수 없다. 큰 오픈 전에는 task_min을 미리 올린다.
resource "aws_appautoscaling_target" "app" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.app.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = var.task_min
  max_capacity       = var.task_max
}

resource "aws_appautoscaling_policy" "cpu" {
  name               = "${local.name}-cpu-target"
  service_namespace  = aws_appautoscaling_target.app.service_namespace
  resource_id        = aws_appautoscaling_target.app.resource_id
  scalable_dimension = aws_appautoscaling_target.app.scalable_dimension
  policy_type        = "TargetTrackingScaling"

  target_tracking_scaling_policy_configuration {
    target_value = var.cpu_target
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# ---------- 권한 ----------
data "aws_iam_policy_document" "task_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

# 컨테이너를 켜 주는 쪽의 권한: 이미지 받기, 비밀값 읽기, 로그 쓰기
resource "aws_iam_role" "exec" {
  name               = "${local.name}-task-exec"
  assume_role_policy = data.aws_iam_policy_document.task_assume.json
}

data "aws_iam_policy_document" "exec" {
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # 이 동작은 자원을 지정할 수 없다.
  }
  statement {
    sid       = "PullImage"
    actions   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
    resources = [data.aws_ecr_repository.app.arn]
  }
  statement {
    sid       = "ReadOnlyOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [for s in aws_secretsmanager_secret.app : s.arn]
  }
  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.app.arn}:*"]
  }
}

resource "aws_iam_role_policy" "exec" {
  name   = "start-task"
  role   = aws_iam_role.exec.id
  policy = data.aws_iam_policy_document.exec.json
}

# 앱 자신의 권한: AWS를 부를 일이 없어 비워 둔다. 앱이 뚫려도 AWS 자원에는 손대지 못한다.
resource "aws_iam_role" "task" {
  name               = "${local.name}-task"
  assume_role_policy = data.aws_iam_policy_document.task_assume.json
}

# 장애 시험 때만: 컨테이너 안에서 명령을 실행하는 통로
resource "aws_iam_role_policy" "task_chaos" {
  count = var.chaos_exec ? 1 : 0
  name  = "chaos-exec"
  role  = aws_iam_role.task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel", "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"]
      Resource = "*"
    }]
  })
}
