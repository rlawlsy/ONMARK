"""scripts/deploy.sh를 가짜 aws 명령으로 시험한다. AWS에는 연결하지 않는다.
실행: pip install jmespath==1.1.0 && python tests/deploy_test.py"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
OLD, NEW = "a" * 40, "b" * 40
IMG = "123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/onmark:"


def fake_aws(state_file, args):
    """deploy.sh가 부르는 명령에만 답한다. --query는 진짜 aws와 같은 문법(JMESPath)으로 계산한다."""
    import jmespath

    path = pathlib.Path(state_file)
    st = json.loads(path.read_text("utf-8"))
    cmd = args[1]
    opt = {a: args[i + 1] for i, a in enumerate(args[:-1]) if a.startswith("--")}
    st["calls"].append(cmd)
    err = None
    if cmd == "describe-images":
        tag = opt["--image-ids"].split("=")[1]
        out = {"imageDetails": [{"registryId": "123456789012"}]}
        if tag not in st["images"]:
            err = "ImageNotFoundException"
    elif cmd == "describe-services":
        n = st["polls"] = st["polls"] + 1
        if st["mode"] == "no-cluster":
            err, out = "An error occurred (ClusterNotFoundException)", {}
        elif st["mode"] == "denied":
            err, out = "An error occurred (AccessDeniedException)", {}
        elif st["mode"] == "off":
            out = {"services": [{"status": "INACTIVE", "deployments": []}]}
        else:
            old = {"id": "d-old", "status": "ACTIVE", "taskDefinition": "onmark:3", "rolloutState": "COMPLETED", "runningCount": 2, "desiredCount": 2}
            new = {"id": "d-new", "status": "PRIMARY", "taskDefinition": "onmark:5", "rolloutState": "IN_PROGRESS", "runningCount": 1, "desiredCount": 2}
            deps = [new, old]
            if st["mode"] == "ok" and n >= 4:
                deps = [dict(new, rolloutState="COMPLETED", runningCount=2)]
            if st["mode"] == "flaky" and n == 3:
                err = "Rate exceeded"
            if st["mode"] == "flaky" and n >= 4:
                deps = [dict(new, rolloutState="COMPLETED", runningCount=2)]
            if st["mode"] == "bad" and n >= 4:
                deps = [dict(old, id="d-back", status="PRIMARY"), dict(new, status="ACTIVE", rolloutState="FAILED", runningCount=0)]
            if st["mode"] == "gone" and n >= 4:
                deps = [dict(old, id="d-back", status="PRIMARY")]
            out = {"services": [{"status": "ACTIVE", "deployments": deps, "events": [{"message": "rolling back to deployment d-old."}]}]}
    elif cmd == "describe-task-definition":
        ref = opt["--task-definition"]
        image = OLD if ref == "onmark:3" else "c" * 40
        out = {"taskDefinition": {"taskDefinitionArn": f"arn/{ref}", "revision": 4, "status": "ACTIVE", "registeredBy": "x", "compatibilities": ["FARGATE"],
                                  "family": "onmark", "cpu": "512", "memory": "1024", "volumes": [],
                                  "containerDefinitions": [{"name": "app", "image": IMG + image, "environment": [{"name": "DB_HOST", "value": "db"}]}]}}
    elif cmd == "register-task-definition":
        st["registered"] = json.loads(opt["--cli-input-json"])
        out = {"taskDefinition": {"taskDefinitionArn": "arn:aws:ecs:x:123456789012:task-definition/onmark:5"}}
    elif cmd == "update-service":
        st["updated"] = opt["--task-definition"]
        out = {"service": {"deployments": [{"id": "d-new", "status": "PRIMARY"}, {"id": "d-old", "status": "ACTIVE"}]}}
    path.write_text(json.dumps(st), "utf-8")
    if err:
        sys.exit(err)
    val = jmespath.search(opt["--query"], out)
    if opt["--output"] == "json":
        print(json.dumps(val))
    else:
        print("\t".join("None" if v is None else str(v) for v in val) if isinstance(val, list) else val)


class Deploy(unittest.TestCase):
    def run_deploy(self, mode, sha=NEW, images=(OLD, NEW), limit="60"):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            state = tmp / "state.json"
            state.write_text(json.dumps({"mode": mode, "images": images, "polls": 0, "calls": []}), "utf-8")
            fake = tmp / "aws"
            fake.write_text(f'#!/bin/sh\nexec "{pathlib.Path(sys.executable).as_posix()}" "{pathlib.Path(__file__).resolve().as_posix()}" --fake "{state.as_posix()}" "$@"\n', "utf-8", newline="\n")
            fake.chmod(0o755)
            env = dict(os.environ, PATH=str(tmp) + os.pathsep + os.environ["PATH"], POLL_SEC="0", TIMEOUT_SEC=limit, PYTHONIOENCODING="utf-8")
            r = subprocess.run([shutil.which("bash"), str(ROOT / "scripts/deploy.sh"), sha], env=env, capture_output=True, text=True, encoding="utf-8", timeout=90)
            return r, json.loads(state.read_text("utf-8"))

    def test_success_changes_only_image(self):
        r, st = self.run_deploy("ok")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("배포 완료: bbbbbbb", r.stdout)
        app = st["registered"]["containerDefinitions"][0]
        self.assertEqual(app["image"], IMG + NEW)
        self.assertEqual(app["environment"], [{"name": "DB_HOST", "value": "db"}])
        self.assertNotIn("revision", st["registered"])
        self.assertNotIn("registeredBy", st["registered"])
        self.assertTrue(st["updated"].endswith("onmark:5"))

    def test_failed_rollout_reports_running_version(self):
        for mode in ("bad", "gone"):
            with self.subTest(mode):
                r, _ = self.run_deploy(mode)
                self.assertEqual(r.returncode, 1)
                self.assertIn("배포 실패: bbbbbbb", r.stderr)
                self.assertIn("rolling back", r.stderr)
                self.assertIn("지금 서비스가 쓰는 버전: aaaaaaa", r.stderr)

    def test_one_failed_poll_is_not_a_failed_deploy(self):
        r, _ = self.run_deploy("flaky")
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_service_off_only_keeps_image(self):
        for mode in ("off", "no-cluster"):
            with self.subTest(mode):
                r, st = self.run_deploy(mode)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertIn("꺼져 있어", r.stdout)
                self.assertNotIn("update-service", st["calls"])

    def test_no_permission_is_an_error(self):
        r, st = self.run_deploy("denied")
        self.assertEqual(r.returncode, 1)
        self.assertNotIn("update-service", st["calls"])

    def test_missing_image_stops_before_touching_service(self):
        r, st = self.run_deploy("ok", images=(OLD,))
        self.assertEqual(r.returncode, 1)
        self.assertEqual(st["calls"], ["describe-images"])

    def test_timeout(self):
        r, _ = self.run_deploy("stuck", limit="2")
        self.assertEqual(r.returncode, 1)
        self.assertIn("시간 안에", r.stderr)

    def test_bad_version_rejected(self):
        for sha in ("", "latest", "abc1234", NEW + "; echo x"):
            r, st = self.run_deploy("ok", sha=sha)
            self.assertEqual(r.returncode, 2)
            self.assertEqual(st["calls"], [])


if __name__ == "__main__":
    if sys.argv[1:2] == ["--fake"]:
        fake_aws(sys.argv[2], sys.argv[3:])
    else:
        unittest.main(verbosity=2)
