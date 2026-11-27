import base64
import contextlib
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Lock
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import UUID


import benchmark_concurrent


def access_token(subject, signature):
    claims = {"iss": "https://example.invalid/pool", "sub": subject, "token_use": "access"}
    encoded = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return f"e30.{encoded}.{signature}"


class ConcurrentBenchmarkTests(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        root = Path(self.folder.name)
        corpus = root / "corpus"
        corpus.mkdir()
        for index in range(1, 5):
            (corpus / f"sample-{index}.txt").write_text(f"Invoice {index}.")
        token_file = root / "tokens.txt"
        self.tokens = [access_token(str(index), "test-bearer-secret") for index in range(1, 5)]
        token_file.write_text("\n".join(self.tokens))
        self.args = SimpleNamespace(
            api="http://127.0.0.1:8000",
            corpus=corpus,
            clients=4,
            condition="fixed",
            output=root / "results.json",
            tokens_file=token_file,
            shared_token=False,
            timeout=10,
            request_timeout=3,
            poll_interval=0.01,
        )

    def run_benchmark(self, transport):
        with patch.object(benchmark_concurrent, "http", side_effect=transport):
            with contextlib.redirect_stdout(io.StringIO()):
                completed = benchmark_concurrent.benchmark(self.args)
        return completed, json.loads(self.args.output.read_text())

    def test_releases_clients_together_to_upload_and_read_their_own_files(self):
        sessions = Barrier(4, timeout=3)
        stages = {}
        lock = Lock()

        def transport(method, url, label, data=None, headers=None, default_timeout=20):
            self.assertGreater(default_timeout, 0)
            self.assertLessEqual(default_timeout, 3)
            if method == "POST" and url.endswith("/v1/uploads"):
                index = self.tokens.index(headers["Authorization"].removeprefix("Bearer ")) + 1
                file = json.loads(data)["files"]
                self.assertEqual(file, [{"name": f"sample-{index}.txt", "size": 10}])
                file_id = str(UUID(int=index))
                with lock:
                    stages[file_id] = ["session"]
                sessions.wait()
                return json.dumps({"uploads": [{
                    "index": 0,
                    "file": {"id": file_id},
                    "url": f"https://example.s3.us-east-1.amazonaws.com/{file_id}?signature=presigned-secret",
                    "headers": {"Content-Type": "application/octet-stream", "If-None-Match": "*"},
                }]}).encode()
            if method == "PUT":
                file_id = url.split("/")[-1].split("?")[0]
                index = UUID(file_id).int
                self.assertEqual(data.read(), f"Invoice {index}.".encode())
                self.assertEqual(headers, {
                    "Content-Length": "10",
                    "Content-Type": "application/octet-stream",
                    "If-None-Match": "*",
                })
                stages[file_id].append("transfer")
                return b""
            file_id = url.split("/")[-2 if method == "POST" else -1]
            index = UUID(file_id).int
            self.assertEqual(headers["Authorization"], f"Bearer {self.tokens[index - 1]}")
            if method == "POST":
                stages[file_id].append("confirm")
                return json.dumps({"id": file_id, "status": "queued"}).encode()
            stages[file_id].append("status")
            return json.dumps({
                "id": file_id,
                "status": "done",
                "attempts": 1,
                "duplicate": False,
                "queuedAt": "2026-01-01T00:00:00+00:00",
                "startedAt": "2026-01-01T00:00:01+00:00",
                "processedAt": "2026-01-01T00:00:03+00:00",
                "previewUrl": "https://example.invalid/?signature=presigned-secret",
                "error": "test-bearer-secret",
            }).encode()

        completed, report = self.run_benchmark(transport)
        self.assertTrue(completed)
        self.assertEqual(list(stages.values()), [["session", "transfer", "confirm", "status"]] * 4)
        self.assertEqual(report["credentialMode"], "distinct_cognito_subjects")
        self.assertEqual(report["distinctCredentialSubjects"], 4)
        self.assertEqual(report["summary"]["completed"], 4)
        self.assertEqual(report["summary"]["processedBytes"], 40)
        self.assertEqual(report["summary"]["latencySeconds"]["queueWait"]["p95"], 1)
        self.assertEqual(report["summary"]["latencySeconds"]["workerProcessing"]["p95"], 2)
        self.assertEqual(len(report["corpusSha256"]), 64)
        self.assertEqual([item["status"] for item in report["files"]], ["done"] * 4)
        for secret in ("test-bearer-secret", "presigned-secret"):
            self.assertNotIn(secret, self.args.output.read_text())

    def test_rejects_separate_tokens_for_the_same_subject_before_requests(self):
        repeated_subjects = [access_token("same-owner", f"secret-{index}") for index in range(4)]
        self.args.tokens_file.write_text("\n".join(repeated_subjects))
        with patch.object(benchmark_concurrent, "http") as transport:
            with self.assertRaisesRegex(RuntimeError, "distinct"):
                benchmark_concurrent.benchmark(self.args)
            transport.assert_not_called()
        self.assertFalse(self.args.output.exists())

    def test_records_shared_identity_and_stage_failures_without_response_data(self):
        self.args.shared_token = True
        self.args.tokens_file = None

        def transport(method, url, label, data=None, headers=None, default_timeout=20):
            self.assertEqual(method, "POST")
            self.assertEqual(headers["Authorization"], "Bearer local-shared-secret")
            if json.loads(data)["files"][0]["name"] == "sample-1.txt":
                raise RuntimeError(f"{label} returned HTTP 429.")
            return json.dumps({"uploads": [{
                "index": 0,
                "file": {"id": str(UUID(int=2))},
                "url": "https://untrusted.invalid/presigned-secret",
                "headers": {"Content-Type": "application/octet-stream", "If-None-Match": "*"},
            }]}).encode()

        with patch.dict(os.environ, {"ROOTBOX_SMOKE_TOKEN": "local-shared-secret"}):
            completed, report = self.run_benchmark(transport)
        self.assertFalse(completed)
        self.assertEqual(report["credentialMode"], "shared_token")
        self.assertEqual(report["distinctCredentialSubjects"], 1)
        self.assertEqual(report["summary"]["completed"], 0)
        self.assertEqual(report["files"][0]["httpStatus"], 429)
        self.assertEqual(report["files"][1]["failureStage"], "session")
        self.assertNotIn("local-shared-secret", self.args.output.read_text())
        self.assertNotIn("presigned-secret", self.args.output.read_text())

    def test_a_late_response_cannot_begin_another_stage(self):
        self.args.timeout = 0.1
        self.args.shared_token = True
        self.args.tokens_file = None
        def transport(method, url, label, data=None, headers=None, default_timeout=20):
            self.assertLessEqual(default_timeout, 0.1)
            if method != "POST" or not url.endswith("/v1/uploads"):
                self.fail("A client started another request after the run deadline.")
            time.sleep(0.15)
            return b"{}"

        with patch.dict(os.environ, {"ROOTBOX_SMOKE_TOKEN": "local-shared-secret"}):
            completed, report = self.run_benchmark(transport)
        self.assertFalse(completed)
        self.assertEqual(report["summary"]["statusCounts"], {"deadline_exceeded": 4})
        self.assertTrue(all(item["failureStage"] == "session" for item in report["files"]))


if __name__ == "__main__":
    unittest.main()
