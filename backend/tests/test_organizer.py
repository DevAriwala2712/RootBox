import pytest

from backend.organizer import suggest_folder


def test_suggest_folder_matches_a_filename_keyword():
    suggestion = suggest_folder("receipt.txt", "Office supplies")

    assert suggestion.folder == "Finance"
    assert suggestion.keyword == "receipt"
    assert "receipt" in suggestion.reason


def test_suggest_folder_explains_a_conflict():
    suggestion = suggest_folder("notes.txt", "The INVOICE was attached to the contract.")

    assert suggestion.folder == "Needs review"
    assert suggestion.keyword is None
    assert "Finance (invoice)" in suggestion.reason
    assert "Legal (contract)" in suggestion.reason


@pytest.mark.parametrize("text", ["Coffee and tea", "Redesigned layout", ""])
def test_suggest_folder_requires_a_whole_keyword(text):
    suggestion = suggest_folder("notes.txt", text)

    assert suggestion.folder == "Needs review"
    assert suggestion.keyword is None
    assert "No keyword" in suggestion.reason
