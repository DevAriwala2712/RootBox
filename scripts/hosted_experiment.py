"""Run a Rootbox burst while independently recording ECS and SQS telemetry."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
from time import monotonic, sleep

import boto3


def run(args):
    ecs, scaling, sqs = [boto3.client(service) for service in ("ecs", "application-autoscaling", "sqs")]
    target = f"service/{args.cluster}/{args.service}"
    service = {"cluster": args.cluster, "services": [args.service]}
    identity = {"ServiceNamespace": "ecs", "ResourceId": target, "ScalableDimension": "ecs:service:DesiredCount"}
    if not scaling.describe_scalable_targets(ServiceNamespace="ecs", ResourceIds=[target])["ScalableTargets"]:
        raise RuntimeError("The Rootbox autoscaling target has not been registered.")
    scaling.register_scalable_target(**identity, SuspendedState={
        "DynamicScalingInSuspended": True, "DynamicScalingOutSuspended": True, "ScheduledScalingSuspended": True,
    })
    try:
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
            scaling.register_scalable_target(**identity, SuspendedState={
                "DynamicScalingInSuspended": False, "DynamicScalingOutSuspended": False, "ScheduledScalingSuspended": False,
            })
        report = args.output.with_suffix(".ecs.json")
        env = {**os.environ, "ROOTBOX_SMOKE_TOKEN": args.token_file.read_text().strip()}
        command = [sys.executable, str(args.runner), "--api", args.api, "--corpus", str(args.corpus), "--condition", args.condition,
                   "--clients", "16", "--timeout", "1200", "--output", str(args.output)]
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
        # Return to the declared scaling policy so the next operator starts from a known state.
        scaling.register_scalable_target(**identity, SuspendedState={
            "DynamicScalingInSuspended": False, "DynamicScalingOutSuspended": False, "ScheduledScalingSuspended": False,
        })


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    for value in ("cluster", "service", "queue", "api"):
        parser.add_argument("--" + value, required=True)
    for value in ("runner", "corpus", "output", "token-file"):
        parser.add_argument("--" + value, type=Path, required=True)
    parser.add_argument("--condition", choices=["fixed", "autoscale"], required=True)
    run(parser.parse_args())
