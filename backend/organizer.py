"""Rules-based folder suggestions for processed files."""
import re
from typing import NamedTuple

from .extract import RULES


class FolderSuggestion(NamedTuple):
    folder: str
    keyword: str | None
    reason: str


def suggest_folder(name, text, rules=RULES):
    """Match whole keywords from the built-in groups against the name and text."""
    content = f"{name} {text}".casefold()
    matches = []
    for group, keywords in rules.items():
        match = re.search(rf"\b(?:{keywords})\b", content)
        if match:
            matches.append((group.capitalize(), match.group()))

    if len(matches) == 1:
        folder, keyword = matches[0]
        return FolderSuggestion(folder, keyword, f'Matched keyword "{keyword}".')
    if matches:
        details = ", ".join(f"{folder} ({keyword})" for folder, keyword in matches)
        return FolderSuggestion("Needs review", None, f"Conflicting matches: {details}.")
    return FolderSuggestion("Needs review", None, "No keyword matched the file name or extracted text.")
