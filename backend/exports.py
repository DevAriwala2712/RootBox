"""Create bounded ZIP snapshots from the private stored originals."""
import logging
import re
import unicodedata
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

from botocore.exceptions import BotoCoreError, ClientError

from .organizer import suggest_folder
from .review import checklist_status

MAX_EXPORT_BYTES = 100_000_000
logger = logging.getLogger("rootbox.exports")


class ExportError(ValueError):
    pass


def safe_component(value, fallback):
    value = unicodedata.normalize("NFC", value).replace("\\", "/").rsplit("/", 1)[-1]
    value = re.sub(r'[<>:"|?*\x00-\x1f\x7f]', "_", value).strip(" .")
    if not value:
        return fallback
    if re.match(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)", value):
        value = "_" + value
    suffix = Path(value).suffix
    return value if len(value) <= 160 else value[: 160 - min(len(suffix), 24)] + suffix[:24]


def choose_path(folder, name, used):
    suffix = Path(name).suffix
    stem = name[:-len(suffix)] if suffix else name
    path = f"{folder}/{name}"
    number = 2
    while path.casefold() in used:
        path = f"{folder}/{stem} ({number}){suffix}"
        number += 1
    used.add(path.casefold())
    return path


def snapshot_files(files, review, allow_incomplete):
    missing = [
        item["label"] for item, status in zip(review["checklist"], checklist_status(review, files), strict=True)
        if item["required"] and status["status"] != "Complete"
    ]
    if missing and not allow_incomplete:
        raise ExportError("Confirm export without these required items: " + ", ".join(missing) + ".")
    decisions = review["files"]
    selection = [row for row in files if row["status"] == "done" and decisions.get(str(row["id"]), {}).get("included")]
    return snapshot_selection(selection, decisions)


def snapshot_selection(selection, decisions):
    if not selection:
        raise ExportError("Include at least one processed file before building a ZIP.")
    if sum(row["size"] for row in selection) > MAX_EXPORT_BYTES:
        raise ExportError("The selected files exceed the 100 MB ZIP source limit.")
    snapshot, used = [], set()
    for row in selection:
        suggestion = decisions[str(row["id"])].get("folder") or suggest_folder(
            row["name"], row["extracted_text"],
        ).folder
        folder, name = safe_component(suggestion, "Needs review"), safe_component(row["name"], "file")
        snapshot.append({
            "path": choose_path(folder, name, used), "key": row["download_key"],
            "size": row["size"], "sha256": row["content_sha256"],
        })
    return snapshot


def build_next_export(store, objects):
    job = store.claim_export()
    if not job:
        return
    key = f"exports/{job['id']}/{job['attempt_id']}.zip"
    error = None
    try:
        with TemporaryDirectory(prefix="rootbox-export-") as temp:
            source, destination = Path(temp) / "file", Path(temp) / "export.zip"
            with ZipFile(destination, "w", ZIP_DEFLATED, compresslevel=3) as archive:
                for entry in job["snapshot"]:
                    head = objects.head(entry["key"])
                    if not head or head["ContentLength"] != entry["size"]:
                        raise ExportError(f"Source unavailable for {entry['path']}.")
                    digest = objects.download(entry["key"], head["ETag"], entry["size"], source)
                    if entry["sha256"] and digest != entry["sha256"]:
                        raise ExportError(f"Source changed for {entry['path']}.")
                    archive.write(source, entry["path"])
            objects.put_archive(key, destination)
    except ExportError as failure:
        error = str(failure)
    except (OSError, BotoCoreError, ClientError):
        logger.exception("Could not build export %s", job["id"])
        error = "Storage was unavailable while building the ZIP. Try again."
    store.finish_export(job["id"], job["attempt_id"], key, error)
