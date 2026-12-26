"""Focused img2cad generation, previews and rollback check; uses temporary models."""
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
import cad_cli as cad

SOURCE = '''from build123d import *
PARAMS = {"length":60.0,"width":40.0,"height":8.0,"hole_d":10.0}
def gen_step():
    with BuildPart() as p:
        Box(PARAMS["length"],PARAMS["width"],PARAMS["height"])
        Hole(PARAMS["hole_d"]/2)
    return p.part
'''

with tempfile.TemporaryDirectory(prefix="img2cad-check-") as folder:
    with patch.object(cad, "MODELS", Path(folder)):
        result = cad.cmd_image_to_cad("image_plate", SOURCE, [60, 40, 8])
        assert result["ok"] and result["qa"]["pass"], result
        assert len(result["images"]) == 4
        assert all((Path(folder) / "image_plate" / f"image_plate.view_{v}.png").is_file()
                   for v in ("iso", "front", "right", "top"))
        originals = {p.name: p.read_bytes() for p in (Path(folder) / "image_plate").iterdir() if p.is_file()}
        try:
            cad.cmd_image_to_cad("image_plate", SOURCE)
            raise AssertionError("same-name model must be protected")
        except ValueError:
            pass
        failed = cad.cmd_image_to_cad("image_plate", SOURCE.replace('60.0', '70.0'), [60, 40, 8], overwrite=True)
        assert not failed["ok"] and failed["rolled_back"]
        assert not cad._should_publish_latest("img2cad", failed)
        assert originals == {p.name: p.read_bytes() for p in (Path(folder) / "image_plate").iterdir() if p.is_file()}
print("PASS img2cad: editable STEP+GLB, four previews, overwrite protection, failed iteration rollback")
