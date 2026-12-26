"""Canonical per-part artifact locations shared by CLI and feature evaluation."""
import re
from pathlib import Path

ARTIFACT = re.compile(r"^(.+)\.(?:step\.py|sketch\.json|model\.json|history\.json|topology\.json|qa\.json|ir\.json|brief\.json|similarity\.json|advice\.json|view_(?:iso|front|right|top)\.png|ref\.(?:png|jpg|jpeg|webp)|step|stp|stl|glb)$")

def model_file(root, filename):
    root = Path(root)
    text = str(filename)
    if Path(text).name != text:
        return root / text
    match = re.fullmatch(r"\.(.+)\.base\.step", text) or ARTIFACT.fullmatch(text)
    if not match or not re.fullmatch(r"[\w-]{1,64}", match[1]):
        return root / text
    folder = root / match[1]
    folder.mkdir(parents=True, exist_ok=True)
    return folder / text
