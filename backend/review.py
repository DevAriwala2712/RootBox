"""Saved organizer review and derived checklist status."""
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints
from typing import Annotated


Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Keyword = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class FileDecision(BaseModel):
    folder: Label | None = None
    included: bool = False


class ChecklistItem(BaseModel):
    label: Label
    required: bool = True
    keywords: list[Keyword] = Field(default_factory=list, max_length=10)
    file_id: UUID | None = Field(default=None, alias="fileId")


class OrganizerReview(BaseModel):
    revision: int = Field(default=0, ge=0)
    folders: list[Label] = Field(default_factory=list, max_length=50)
    files: dict[UUID, FileDecision] = Field(default_factory=dict, max_length=300)
    checklist: list[ChecklistItem] = Field(default_factory=list, max_length=30)


def checklist_status(review, files):
    by_id = {str(file["id"]): file for file in files}
    items = []
    for item in review["checklist"]:
        file = by_id.get(item["fileId"])
        included = file and review["files"].get(item["fileId"], {}).get("included")
        if included and file["status"] == "done":
            status = "Complete"
        elif file:
            status = "Needs review"
        else:
            status = "Missing"
        items.append({"status": status})
    return items
