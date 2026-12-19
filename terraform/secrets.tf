# 비밀값 세 개는 Terraform이 만들어 Secrets Manager에만 넣는다. ephemeral과 _wo(쓰기 전용)를 써서
# 상태 파일(tfstate)과 plan 파일에는 값이 남지 않는다. 바꾸려면 secret_versions의 번호를 올린다.
locals {
  secrets = {
    db          = "PostgreSQL master password"
    admin-token = "Admin API token"
    pin         = "HMAC key for registration PINs (changing it invalidates every PIN)"
  }
}

ephemeral "random_password" "app" {
  for_each = local.secrets
  length   = 40
  special  = false
}

# 실제 값을 나르지 않는 AWS 관리형 키로 암호화한다(CMK 비용 절감).
#trivy:ignore:AWS-0098
resource "aws_secretsmanager_secret" "app" {
  for_each                = local.secrets
  name_prefix             = "${local.name}-${each.key}-"
  description             = each.value
  recovery_window_in_days = 0 # 지우고 다시 만드는 일이 잦아 바로 지운다.
}

resource "aws_secretsmanager_secret_version" "app" {
  for_each                 = local.secrets
  secret_id                = aws_secretsmanager_secret.app[each.key].id
  secret_string_wo         = ephemeral.random_password.app[each.key].result
  secret_string_wo_version = var.secret_versions[each.key]
}

# DB에는 방금 저장된 값을 다시 읽어 넣는다. 중간에 실패해도 둘이 어긋나지 않는다.
ephemeral "aws_secretsmanager_secret_version" "db" {
  secret_id = aws_secretsmanager_secret_version.app["db"].secret_id
}
