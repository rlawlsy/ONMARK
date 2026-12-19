package main

import rego.v1

rc(type, after) := {"address": sprintf("%s.t", [type]), "type": type, "change": {"actions": ["create"], "after": after}}

test_ssh_open_denied if {
	count(deny) == 1 with input as {"resource_changes": [rc("aws_vpc_security_group_ingress_rule", {"cidr_ipv4": "0.0.0.0/0", "from_port": 22, "ip_protocol": "tcp"})]}
}

test_http_open_allowed if {
	count(deny) == 0 with input as {"resource_changes": [rc("aws_vpc_security_group_ingress_rule", {"cidr_ipv4": "0.0.0.0/0", "from_port": 80, "ip_protocol": "tcp"})]}
}

test_public_lb_denied if {
	count(deny) == 1 with input as {"resource_changes": [rc("aws_lb", {"internal": false})]}
}

test_internal_lb_allowed if {
	count(deny) == 0 with input as {"resource_changes": [rc("aws_lb", {"internal": true})]}
}

test_public_task_denied if {
	count(deny) == 1 with input as {"resource_changes": [rc("aws_ecs_service", {"network_configuration": [{"assign_public_ip": true}]})]}
}

good_image := "x.dkr.ecr.ap-southeast-2.amazonaws.com/onmark:0123456789abcdef0123456789abcdef01234567"

task(cpu, memory, def) := rc("aws_ecs_task_definition", {"cpu": cpu, "memory": memory, "container_definitions": json.marshal([def])})

test_good_task_allowed if {
	count(deny) == 0 with input as {"resource_changes": [task("512", "1024", {"image": good_image, "environment": [{"name": "DB_HOST", "value": "db"}], "secrets": [{"name": "DB_PASSWORD", "valueFrom": "arn"}]})]}
}

test_big_task_denied if {
	count(deny) == 2 with input as {"resource_changes": [task("4096", "8192", {"image": good_image})]}
}

test_too_many_tasks_denied if {
	count(deny) == 1 with input as {"resource_changes": [rc("aws_appautoscaling_target", {"max_capacity": 50})]}
}

test_plain_secret_denied if {
	count(deny) == 1 with input as {"resource_changes": [task("512", "1024", {"image": good_image, "environment": [{"name": "ADMIN_TOKEN", "value": "x"}]})]}
}

test_latest_image_denied if {
	count(deny) == 1 with input as {"resource_changes": [task("512", "1024", {"image": "onmark:latest"})]}
}

test_privileged_denied if {
	count(deny) == 1 with input as {"resource_changes": [task("512", "1024", {"image": good_image, "privileged": true})]}
}

test_secret_in_state_denied if {
	count(deny) == 2 with input as {"resource_changes": [
		rc("aws_db_instance", {"storage_encrypted": true, "publicly_accessible": false, "password": "x"}),
		rc("aws_secretsmanager_secret_version", {"secret_string": "x"}),
	]}
}

test_write_only_secret_allowed if {
	count(deny) == 0 with input as {"resource_changes": [
		rc("aws_db_instance", {"storage_encrypted": true, "publicly_accessible": false, "password": null}),
		rc("aws_secretsmanager_secret_version", {"secret_string": null}),
	]}
}

test_unknown_containers_warn if {
	count(warn) == 1 with input as {"resource_changes": [{"address": "t", "type": "aws_ecs_task_definition", "change": {"actions": ["create"], "after": {"cpu": "512", "memory": "1024"}, "after_unknown": {"container_definitions": true}}}]}
}

test_exec_warns if {
	count(warn) == 1 with input as {"resource_changes": [rc("aws_ecs_service", {"enable_execute_command": true})]}
}

test_unencrypted_public_db_denied if {
	count(deny) == 2 with input as {"resource_changes": [rc("aws_db_instance", {"storage_encrypted": false, "publicly_accessible": true})]}
}

test_redis_plaintext_denied if {
	count(deny) == 1 with input as {"resource_changes": [rc("aws_elasticache_replication_group", {"transit_encryption_enabled": false})]}
}

test_open_egress_warns if {
	count(warn) == 1 with input as {"resource_changes": [rc("aws_vpc_security_group_egress_rule", {"cidr_ipv4": "0.0.0.0/0", "ip_protocol": "-1"})]}
}
