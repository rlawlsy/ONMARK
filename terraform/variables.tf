variable "region" {
  description = "AWS 리전"
  type        = string
  default     = "ap-southeast-2"
}

variable "project" {
  description = "자원 이름 앞에 붙는 프로젝트 이름"
  type        = string
  default     = "onmark"
}

variable "owner" {
  description = "Owner 태그 값"
  type        = string
  default     = "student"
}

variable "vpc_cidr" {
  description = "VPC CIDR"
  type        = string
  default     = "10.20.0.0/16"
}

variable "az_count" {
  description = "사용할 가용 영역 수(2 이상)"
  type        = number
  default     = 2

  validation {
    condition     = var.az_count >= 2 && var.az_count <= 3
    error_message = "az_count는 2~3이어야 합니다(이중화)."
  }
}

variable "nat_per_az" {
  description = "true면 AZ마다 NAT 게이트웨이(가용성↑, 비용↑). false면 1개(비용 우선)"
  type        = bool
  default     = false
}

# ---------- 앱 컨테이너 ----------
variable "image_tag" {
  description = "처음 켤 때 쓸 이미지(커밋 번호 40자). 그 뒤의 버전은 scripts/deploy.sh가 바꾼다"
  type        = string

  validation {
    condition     = can(regex("^[0-9a-f]{40}$", var.image_tag))
    error_message = "image_tag는 커밋 번호 40자여야 합니다(latest처럼 바뀌는 이름은 쓰지 않습니다)."
  }
}

variable "task_cpu" {
  description = "컨테이너 하나의 CPU(1024 = 1 vCPU, 정책 상한 1024)"
  type        = number
  default     = 512
}

variable "task_memory" {
  description = "컨테이너 하나의 메모리(MiB, 정책 상한 2048)"
  type        = number
  default     = 1024
}

variable "task_min" {
  description = "항상 켜 두는 컨테이너 수. 큰 오픈 전에는 미리 올린다"
  type        = number
  default     = 2

  validation {
    condition     = var.task_min >= 2
    error_message = "하나가 멈춰도 서비스가 이어지도록 2 이상이어야 합니다."
  }
}

variable "task_max" {
  description = "자동 확장으로 늘어나는 최대 컨테이너 수"
  type        = number
  default     = 4

  validation {
    condition     = var.task_max >= var.task_min
    error_message = "task_max는 task_min 이상이어야 합니다."
  }
}

variable "db_pool" {
  description = "컨테이너 하나가 여는 최대 DB 연결 수. 배포 중에는 컨테이너가 두 배가 되므로 task_max x 2 x db_pool이 DB 한도를 넘지 않게 한다"
  type        = number
  default     = 10
}

variable "chaos_exec" {
  description = "장애 시험 때만 true. 컨테이너 안에서 명령을 실행할 수 있게 하고, 대신 읽기 전용 설정이 풀린다"
  type        = bool
  default     = false
}

variable "cpu_target" {
  description = "이 CPU 사용률(%)을 넘으면 컨테이너를 늘린다"
  type        = number
  default     = 50
}

variable "cache_enabled" {
  description = "이벤트 목록 Redis 캐시 사용 여부(부하 시험 전/후 비교용)"
  type        = bool
  default     = true
}

variable "redis_gate" {
  description = "Redis 좌석 선차감 사용 여부(부하 시험 전/후 비교용)"
  type        = bool
  default     = true
}

# ---------- 헬스 체크 ----------
variable "hc_interval" {
  description = "ALB 헬스 체크 간격(초)"
  type        = number
  default     = 5
}

variable "hc_timeout" {
  description = "ALB 헬스 체크 타임아웃(초)"
  type        = number
  default     = 2
}

variable "hc_unhealthy_threshold" {
  description = "비정상 판정까지 연속 실패 횟수"
  type        = number
  default     = 2
}

variable "hc_healthy_threshold" {
  description = "정상 판정까지 연속 성공 횟수"
  type        = number
  default     = 2
}

variable "deregistration_delay" {
  description = "타깃 해제 대기(초)"
  type        = number
  default     = 10
}

# ---------- 데이터 계층 ----------
variable "db_instance_class" {
  description = "RDS 인스턴스 클래스. micro(1GB)는 메모리가 모자라 예비 DB로 넘어간 뒤 3분쯤 저장이 밀렸다(evidence/aws)"
  type        = string
  default     = "db.t4g.small"
}

variable "db_multi_az" {
  description = "RDS Multi-AZ(대기 복제본 + 자동 페일오버)"
  type        = bool
  default     = true
}

variable "db_backup_retention_days" {
  description = "RDS 자동 백업 보존 일수(PITR 가능 기간)"
  type        = number
  default     = 7
}

variable "db_deletion_protection" {
  description = "RDS 삭제 보호(계속 운영할 때는 true)"
  type        = bool
  default     = false
}

variable "redis_node_type" {
  description = "ElastiCache 노드 타입"
  type        = string
  default     = "cache.t4g.micro"
}

# ---------- 운영 ----------
variable "alert_email" {
  description = "경보·예산 알림을 받을 이메일(빈 값이면 구독을 만들지 않음)"
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "월 예산(USD). 80% 실제, 100% 예측 시 알림"
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "CloudWatch 로그 보존 일수"
  type        = number
  default     = 30
}

# ---------- 비밀값 ----------
variable "secret_versions" {
  description = "번호를 올리면 그 비밀값을 새로 만든다. 바꾼 뒤에는 scripts/deploy.sh로 컨테이너를 다시 띄워야 적용된다. pin을 바꾸면 지금까지의 신청 비밀번호가 모두 무효가 된다"
  type        = map(number)
  default     = { db = 1, "admin-token" = 1, pin = 1 }
}
