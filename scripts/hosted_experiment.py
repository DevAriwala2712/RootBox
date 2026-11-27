"""Run a Rootbox burst while independently recording ECS and SQS telemetry."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
from time import monotonic, sleep
from urllib.parse import urlsplit

import boto3


def run(args):
    report = args.output.with_suffix(".ecs.json")
    if args.output.exists() or report.exists():
        raise RuntimeError("An output file already exists. Choose a new filename.")
    if args.output.suffix != ".json" or not args.output.parent.is_dir():
        raise RuntimeError("Choose a .json output file in an existing directory.")
    if not args.runner.is_file() or not args.corpus.is_dir() or args.timeout <= 0:
        raise RuntimeError("Set a benchmark runner, corpus directory, and positive timeout.")
    url = urlsplit(args.api)
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        raise RuntimeError("Use the HTTPS Rootbox API origin.")
    token = args.token_file.read_text().strip()
    if not token:
        raise RuntimeError("The token file is empty.")

    ecs, scaling, sqs = [boto3.client(service) for service in ("ecs", "application-autoscaling", "sqs")]
    target = f"service/{args.cluster}/{args.service}"
    service = {"cluster": args.cluster, "services": [args.service]}
    identity = {"ServiceNamespace": "ecs", "ResourceId": target, "ScalableDimension": "ecs:service:DesiredCount"}
    targets = scaling.describe_scalable_targets(
        ServiceNamespace="ecs", ResourceIds=[target], ScalableDimension=identity["ScalableDimension"],
    )["ScalableTargets"]
    if not targets:
        raise RuntimeError("The Rootbox autoscaling target has not been registered.")
    flags = ("DynamicScalingInSuspended", "DynamicScalingOutSuspended", "ScheduledScalingSuspended")
    previous = {flag: targets[0].get("SuspendedState", {}).get(flag, False) for flag in flags}
    try:
        scaling.register_scalable_target(**identity, SuspendedState=dict.fromkeys(flags, True))
        ecs.update_service(cluster=args.cluster, service=args.service, desiredCount=1)
        deadline = monotonic() + 300
        attributes = ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible", "ApproximateNumberOfMessagesDelayed"]

        def observe():
            task = ecs.describe_services(**service)["services"][0]
            backlog = sqs.get_queue_attributes(QueueUrl=args.queue, AttributeNames=attributes)["Attributes"]
            return {"at": datetime.now(timezone.utc).isoformat(), "running": task["runningCount"],
                    "pending": task["pendingCount"], "desired": task["desiredCount"],
                    "visible": int(backlog[attributes[0]]), "inFlight": int(backlog[attributes[1]]),
                    "delayed": int(backlog[attributes[2]])}

        while monotonic() < deadline:
            ready = observe()
            if ready["running"] == ready["desired"] == 1 and not any(ready[k] for k in ("pending", "visible", "inFlight", "delayed")):
                break
            sleep(5)
        else:
            raise RuntimeError("The service did not reach its one-worker empty-queue starting state.")
        if args.condition == "autoscale":
            scaling.register_scalable_target(**identity, SuspendedState=dict.fromkeys(flags, False))
        env = {**os.environ, "ROOTBOX_SMOKE_TOKEN": token}
        command = [sys.executable, str(args.runner), "--api", args.api, "--corpus", str(args.corpus), "--condition", args.condition,
                   "--clients", "16", "--timeout", str(args.timeout), "--output", str(args.output)]
        with report.open("x") as telemetry, subprocess.Popen(command, env=env) as worker:
            while worker.poll() is None:
                telemetry.write(json.dumps(observe()) + "\n")
                telemetry.flush()
                try:
                    worker.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    pass
            telemetry.write(json.dumps(observe()) + "\n")
            if worker.returncode:
                raise RuntimeError(f"The {args.condition} workload exited with code {worker.returncode}.")
    finally:
        scaling.register_scalable_target(**identity, SuspendedState=previous)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    for value in ("cluster", "service", "queue", "api"):
        parser.add_argument("--" + value, required=True)
    for value in ("runner", "corpus", "output", "token-file"):
        parser.add_argument("--" + value, type=Path, required=True)
    parser.add_argument("--condition", choices=["fixed", "autoscale"], required=True)
    parser.add_argument("--timeout", type=int, default=2400)
    run(parser.parse_args())
