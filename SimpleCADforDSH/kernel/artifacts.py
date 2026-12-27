"""Canonical per-part artifact locations shared by CLI and feature evaluation."""
import json
import re
from pathlib import Path

_policy = json.loads((Path(__file__).resolve().parents[1] / "shared" / "artifacts.json").read_text(encoding="utf-8"))
DOCUMENT_EXTENSIONS = tuple(_policy["document"])
_SUFFIXES = (*DOCUMENT_EXTENSIONS, *_policy["exchange"], *_policy["references"])
ARTIFACT = re.compile(r"^(.+)(?:" + "|".join(map(re.escape, _SUFFIXES)) + r")$")

def artifact_path(root, filename):
    root = Path(root)
    text = str(filename)
    if Path(text).name != text:
        return root / text
    match = re.fullmatch(r"\.(.+)\.base\.step", text) or ARTIFACT.fullmatch(text)
    if not match or not re.fullmatch(r"[\w-]{1,64}", match[1]):
        return root / text
    return root / match[1] / text


def model_file(root, filename):
    path = artifact_path(root, filename)
    if path.parent.parent == Path(root) and path.name == str(filename):
        path.parent.mkdir(parents=True, exist_ok=True)
    return path
