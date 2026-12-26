"""Rollback for a single document mutation in the serial CAD worker."""
from contextlib import contextmanager
from model_paths import model_file
from pathlib import Path
from shutil import copy2
from tempfile import TemporaryDirectory

SUFFIXES = (
    "step", "step.py", "glb", "model.json", "history.json", "qa.json",
    "topology.json", "ir.json", "similarity.json", "advice.json",
    "view_iso.png", "view_front.png", "view_right.png", "view_top.png",
)


@contextmanager
def document_edit(root: Path, stem: str):
    root.mkdir(parents=True, exist_ok=True)
    files = [model_file(root, f"{stem}.{suffix}") for suffix in SUFFIXES]
    files.append(model_file(root, f".{stem}.base.step"))
    with TemporaryDirectory(dir=root, prefix=".edit-") as folder:
        backups = {path: Path(folder) / path.name for path in files}
        for path, backup in backups.items():
            if path.is_file():
                copy2(path, backup)
        try:
            yield
        except Exception:
            for path, backup in backups.items():
                if backup.exists():
                    backup.replace(path)
                else:
                    path.unlink(missing_ok=True)
            raise
