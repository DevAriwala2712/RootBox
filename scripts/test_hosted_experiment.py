from argparse import Namespace
from unittest.mock import Mock

import pytest

import hosted_experiment as experiment


@pytest.fixture
def args(tmp_path):
    runner = tmp_path / "benchmark_live.py"
    runner.touch()
    token = tmp_path / "private-token"
    token.write_text("development-fixture")
    corpus = tmp_path / "corpus"
    corpus.mkdir()
    return Namespace(api="https://example.org", cluster="c", service="w", queue="queue", runner=runner,
                     corpus=corpus, output=tmp_path / "output.json", token_file=token, condition="fixed", timeout=1200)


def test_refuses_existing_measurement_before_aws_calls(args, monkeypatch):
    args.output.touch()
    client = Mock()
    monkeypatch.setattr(experiment.boto3, "client", client)
    with pytest.raises(RuntimeError, match="already exists"):
        experiment.run(args)
    client.assert_not_called()


def test_restores_each_scaling_flag_when_startup_fails(args, monkeypatch):
    ecs, scaling, sqs = Mock(), Mock(), Mock()
    original = {"DynamicScalingInSuspended": True, "DynamicScalingOutSuspended": False, "ScheduledScalingSuspended": True}
    scaling.describe_scalable_targets.return_value = {"ScalableTargets": [{"SuspendedState": original}]}
    ecs.update_service.side_effect = RuntimeError("Unable to set worker count.")
    monkeypatch.setattr(experiment.boto3, "client", lambda name: {"ecs": ecs, "application-autoscaling": scaling, "sqs": sqs}[name])
    with pytest.raises(RuntimeError, match="Unable to set worker count"):
        experiment.run(args)
    assert scaling.register_scalable_target.call_args.kwargs["SuspendedState"] == original
