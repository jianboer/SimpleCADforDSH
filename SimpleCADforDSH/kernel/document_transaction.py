"""Rollback for a single document mutation in the serial CAD worker."""
from contextlib import contextmanager
from artifacts import DOCUMENT_EXTENSIONS, model_file
from pathlib import Path
from shutil import copy2
from tempfile import TemporaryDirectory

# Only files written by a geometry transaction are rolled back.
SUFFIXES = tuple(ext for ext in DOCUMENT_EXTENSIONS
                 if ext not in {".sketch.json", ".stl", ".brief.json"})


@contextmanager
def document_edit(root: Path, stem: str):
    root.mkdir(parents=True, exist_ok=True)
    files = [model_file(root, f"{stem}{suffix}") for suffix in SUFFIXES]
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
