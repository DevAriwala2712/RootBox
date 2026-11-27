import pytest

import benchmark_live


def test_retries_transient_read_but_logs_gateway_failure(monkeypatch):
    responses = iter([RuntimeError("Rootbox read returned HTTP 502."), {"status": "done"}])

    def read(_path):
        result = next(responses)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(benchmark_live.time, "sleep", lambda _seconds: None)
    failures = []
    assert benchmark_live.get_with_retry(read, "/v1/files/test", failures, float("inf")) == {"status": "done"}
    assert failures == [{"path": "/v1/files/test", "kind": "502"}]


def test_permanent_read_error_is_reported_without_retry():
    def read(_path):
        raise RuntimeError("Rootbox read returned HTTP 401.")

    with pytest.raises(RuntimeError, match="401"):
        benchmark_live.get_with_retry(read, "/v1/files/test", [], float("inf"))
