# 한 번 만들어 계속 두는 것: 이미지 저장소와 GitHub 배포 권한. 서비스(../)를 지워도 남아서,
# 꺼 둔 동안 올린 버전도 이미지로 쌓이고 다시 켤 때 최신 버전으로 시작한다. 요금은 이미지 저장 용량만 든다.
terraform {
  required_version = ">= 1.11.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "region" {
  description = "AWS 리전"
  type        = string
  default     = "ap-southeast-2"
}

variable "project" {
  description = "자원 이름 앞에 붙는 프로젝트 이름(../variables.tf와 같아야 한다)"
  type        = string
  default     = "onmark"
}

variable "github_subject" {
  # 2026-07-15 뒤에 만든 저장소는 이름 뒤에 번호가 붙는다. 저장소를 지우고 같은 이름으로 만들어도 번호가 달라 통과하지 못한다.
  # 확인: https://api.github.com/repos/<소유자>/<저장소>/actions/oidc/customization/sub
  description = "배포를 허용할 GitHub 저장소와 브랜치(OIDC sub)"
  type        = string
  default     = "repo:rlawlsy@84462495/ONMARK@1502917444:ref:refs/heads/main"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = var.project, ManagedBy = "terraform", Stack = "bootstrap" }
  }
}

data "aws_caller_identity" "current" {}

locals {
  ecs = "arn:aws:ecs:${var.region}:${data.aws_caller_identity.current.account_id}"
  iam = "arn:aws:iam::${data.aws_caller_identity.current.account_id}"
}

# ---------- 이미지 저장소 ----------
# 이미지에는 비밀값이 없어 AWS 관리형 키로 충분하다(CMK 비용 절감).
#trivy:ignore:AWS-0033
resource "aws_ecr_repository" "app" {
  name                 = var.project
  image_tag_mutability = "IMMUTABLE" # 같은 커밋 번호로 다른 이미지를 덮어쓸 수 없다. 그래야 되돌렸을 때 그때 그 이미지가 나온다.
  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "최근 20개만 남긴다(그 안에서 되돌릴 수 있다)"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 20 }
      action       = { type = "expire" }
    }]
  })
}

# ---------- GitHub Actions 배포 권한 ----------
# 오래 쓰는 키를 GitHub에 저장하지 않는다. main 브랜치의 실행만 그때그때 1시간짜리 권한을 받는다.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "deploy_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [var.github_subject]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name               = "${var.project}-deploy"
  assume_role_policy = data.aws_iam_policy_document.deploy_assume.json
}

# 이미지를 올리고 이 서비스의 버전을 바꾸는 것만 할 수 있다. 네트워크, DB, 비밀번호에는 손댈 수 없다.
data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # 이 동작은 자원을 지정할 수 없다.
  }
  statement {
    sid = "PushImage"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload",
      "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:DescribeImages",
    ]
    resources = [aws_ecr_repository.app.arn]
  }
  statement {
    sid       = "TaskDefinition"
    actions   = ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"]
    resources = ["*"] # 조회는 자원을 지정할 수 없다. 등록만으로는 실행되지 않고, 아래 서비스와 역할로 범위가 묶인다.
  }
  statement {
    sid       = "UpdateService"
    actions   = ["ecs:DescribeServices", "ecs:UpdateService"]
    resources = ["${local.ecs}:service/${var.project}/${var.project}"]
  }
  statement {
    sid       = "PassTaskRoles"
    actions   = ["iam:PassRole"]
    resources = ["${local.iam}:role/${var.project}-task", "${local.iam}:role/${var.project}-task-exec"]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "push-and-deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}

output "repository_url" {
  description = "이미지 저장소 주소"
  value       = aws_ecr_repository.app.repository_url
}

output "deploy_role_arn" {
  description = "GitHub 저장소의 Actions 비밀값 AWS_DEPLOY_ROLE_ARN에 넣을 값"
  value       = aws_iam_role.deploy.arn
}
