"""Run with the CAD Python environment and a local STEP sample."""
import json
import struct
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "kernel"))
import cad_cli as cad

with tempfile.TemporaryDirectory() as folder, patch.object(cad, "MODELS", Path(folder)):
    import build123d
    start = time.perf_counter()
    result = cad.cmd_import_step("sample", Path(sys.argv[1]))
    glb = cad.model_file(cad.MODELS, "sample.glb")
    print("import", time.perf_counter()-start, result["glb_error"], glb.stat().st_size)
    assert result["glb"] and not cad._glb_bad(glb)
    glb.write_bytes(b"broken")
    for attempt in range(2):
        modified = glb.stat().st_mtime_ns
        start = time.perf_counter()
        cad.cmd_preview("sample")
        print("preview", time.perf_counter()-start)
        if attempt:
            assert modified == glb.stat().st_mtime_ns
    buf = glb.read_bytes()
    size = struct.unpack_from("<I", buf, 12)[0]
    doc = json.loads(buf[20:20+size])
    assert doc["meshes"] and not cad._glb_bad(glb)
    topo = json.loads((cad.model_file(cad.MODELS, "sample.topology.json")).read_text())
    prim = doc["meshes"][0]["primitives"][0]
    assert doc["accessors"][prim["indices"]]["count"] == topo["triangleCount"] * 3
