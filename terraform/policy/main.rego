# 온마크 인프라 정책(Conftest / OPA). terraform show -json 으로 만든 plan을 검사한다.
# 실행: conftest test plan.json -p policy
package main

import rego.v1

# 만들어지거나 바뀌는 자원만 본다.
changes contains rc if {
	some rc in input.resource_changes
	some action in rc.change.actions
	action in {"create", "update"}
}

open_cidrs := {"0.0.0.0/0", "::/0"}

public_ports := {80, 443}

# 규칙 1: 인터넷 전체(0.0.0.0/0)에는 80/443만 연다. SSH(22) 등은 금지.
deny contains msg if {
	some rc in changes
	rc.type == "aws_vpc_security_group_ingress_rule"
	after := rc.change.after
	after.cidr_ipv4 in open_cidrs
	not after.from_port in public_ports
	msg := sprintf("[SG-OPEN] %s: 0.0.0.0/0에 %v번 포트를 열 수 없습니다(80/443만 허용)", [rc.address, after.from_port])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_vpc_security_group_ingress_rule"
	after := rc.change.after
	after.cidr_ipv4 in open_cidrs
	after.ip_protocol == "-1"
	msg := sprintf("[SG-OPEN] %s: 0.0.0.0/0에 모든 포트를 열 수 없습니다", [rc.address])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_security_group"
	some rule in rc.change.after.ingress
	some cidr in rule.cidr_blocks
	cidr in open_cidrs
	not rule.from_port in public_ports
	msg := sprintf("[SG-OPEN] %s: 인라인 규칙으로 0.0.0.0/0에 %v번 포트를 열 수 없습니다", [rc.address, rule.from_port])
}

# 로드밸런서는 인터넷에 내놓지 않는다. 들어오는 길은 CloudFront 하나다.
deny contains msg if {
	some rc in changes
	rc.type == "aws_lb"
	rc.change.after.internal != true
	msg := sprintf("[LB-PUBLIC] %s: 로드밸런서는 internal이어야 합니다", [rc.address])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_ecs_service"
	some net in rc.change.after.network_configuration
	net.assign_public_ip
	msg := sprintf("[TASK-PUBLIC] %s: 컨테이너에 공인 IP를 줄 수 없습니다", [rc.address])
}

# 규칙 2: 크기와 개수 상한(비용·폭주 방지).
max_task_cpu := 1024

max_task_memory := 2048

max_task_count := 12

deny contains msg if {
	some rc in changes
	rc.type == "aws_ecs_task_definition"
	to_number(rc.change.after.cpu) > max_task_cpu
	msg := sprintf("[SIZE-CAP] %s: cpu %v는 상한 %v을 넘습니다", [rc.address, rc.change.after.cpu, max_task_cpu])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_ecs_task_definition"
	to_number(rc.change.after.memory) > max_task_memory
	msg := sprintf("[SIZE-CAP] %s: memory %v는 상한 %v을 넘습니다", [rc.address, rc.change.after.memory, max_task_memory])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_appautoscaling_target"
	rc.change.after.max_capacity > max_task_count
	msg := sprintf("[SIZE-CAP] %s: 최대 개수 %v는 상한 %v을 넘습니다", [rc.address, rc.change.after.max_capacity, max_task_count])
}

# 규칙 3: 데이터 저장소는 암호화하고 공개하지 않는다.
deny contains msg if {
	some rc in changes
	rc.type == "aws_db_instance"
	not rc.change.after.storage_encrypted
	msg := sprintf("[DATA-ENC] %s: storage_encrypted가 꺼져 있습니다", [rc.address])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_db_instance"
	rc.change.after.publicly_accessible
	msg := sprintf("[DATA-PUBLIC] %s: RDS를 공개할 수 없습니다", [rc.address])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_elasticache_replication_group"
	not rc.change.after.transit_encryption_enabled
	msg := sprintf("[DATA-ENC] %s: Redis 전송 구간 암호화가 꺼져 있습니다", [rc.address])
}

# 규칙 4: 컨테이너 설정. 비밀값은 Secrets Manager에서 받고, 이미지는 커밋 번호로 고정한다.
containers contains {"address": rc.address, "def": def} if {
	some rc in changes
	rc.type == "aws_ecs_task_definition"
	some def in json.unmarshal(rc.change.after.container_definitions)
}

deny contains msg if {
	some c in containers
	some env in c.def.environment
	regex.match(`(?i)(password|secret|token)`, env.name)
	msg := sprintf("[PLAIN-SECRET] %s: %s를 환경변수에 그대로 넣을 수 없습니다(secrets로 옮기세요)", [c.address, env.name])
}

deny contains msg if {
	some c in containers
	not regex.match(`:[0-9a-f]{40}$`, c.def.image)
	msg := sprintf("[IMAGE-TAG] %s: 이미지는 커밋 번호로 지정해야 합니다", [c.address])
}

deny contains msg if {
	some c in containers
	c.def.privileged
	msg := sprintf("[PRIVILEGED] %s: privileged 컨테이너는 쓸 수 없습니다", [c.address])
}

# 규칙 5: 비밀값을 상태 파일에 남기지 않는다(쓰기 전용 인자 _wo를 쓴다).
state_secrets := {"aws_db_instance": "password", "aws_secretsmanager_secret_version": "secret_string"}

deny contains msg if {
	some rc in changes
	field := state_secrets[rc.type]
	has_value(rc.change, field)
	msg := sprintf("[STATE-SECRET] %s: %s 대신 %s_wo를 쓰세요(상태 파일에 값이 남습니다)", [rc.address, field, field])
}

has_value(change, field) if change.after[field] != null

# 경고(실패시키지는 않음)
warn contains msg if {
	some rc in changes
	rc.type == "aws_ecs_task_definition"
	rc.change.after_unknown.container_definitions == true
	msg := sprintf("[UNCHECKED] %s: DB 주소가 정해지기 전이라 컨테이너 설정을 검사하지 못했습니다. 만든 뒤 plan-check를 한 번 더 돌리세요", [rc.address])
}

warn contains msg if {
	some rc in changes
	rc.type == "aws_ecs_service"
	rc.change.after.enable_execute_command
	msg := sprintf("[EXEC-ON] %s: 컨테이너 안에서 명령을 실행할 수 있습니다(장애 시험이 끝나면 끄세요)", [rc.address])
}

warn contains msg if {
	some rc in changes
	rc.type == "aws_vpc_security_group_egress_rule"
	rc.change.after.ip_protocol == "-1"
	rc.change.after.cidr_ipv4 in open_cidrs
	msg := sprintf("[EGRESS-OPEN] %s: 모든 아웃바운드가 열려 있습니다", [rc.address])
}
