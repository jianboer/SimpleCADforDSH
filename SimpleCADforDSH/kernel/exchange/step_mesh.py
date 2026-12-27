"""Single-pass STEP preview, with triangles grouped in B-rep face order."""
import json
import struct

import numpy as np


def write_step_mesh(shape, path):
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_REVERSED
    from OCP.TopLoc import TopLoc_Location

    shape.mesh(0.001, 0.1)
    vertices, indices, counts = [], [], []
    for face in shape.faces():
        loc = TopLoc_Location()
        mesh = BRep_Tool.Triangulation_s(face.wrapped, loc)
        if mesh is None:
            raise ValueError("STEP face has no triangulation")
        transform = loc.Transformation()
        offset = len(vertices) - 1
        vertices.extend(mesh.Node(i).Transformed(transform).Coord()
                        for i in range(1, mesh.NbNodes() + 1))
        reverse = face.wrapped.Orientation() == TopAbs_REVERSED
        for triangle in mesh.Triangles():
            a, b, c = triangle.Get()
            indices.append((a + offset, (c if reverse else b) + offset,
                            (b if reverse else c) + offset))
        counts.append(mesh.NbTriangles())
    if not indices:
        raise ValueError("STEP has no renderable faces")
    _write_glb(path, np.asarray(vertices, dtype="<f4"), np.asarray(indices, dtype="<u4"))
    return counts


def _write_glb(path, xyz, triangles):
    length = xyz.nbytes + triangles.nbytes
    doc = {
        "asset": {"version": "2.0"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "buffers": [{"byteLength": length}],
        "bufferViews": [
            {"buffer": 0, "byteLength": xyz.nbytes, "target": 34962},
            {"buffer": 0, "byteOffset": xyz.nbytes, "byteLength": triangles.nbytes, "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "type": "VEC3", "count": len(xyz),
             "min": xyz.min(axis=0).tolist(), "max": xyz.max(axis=0).tolist()},
            {"bufferView": 1, "componentType": 5125, "type": "SCALAR", "count": triangles.size},
        ],
    }
    data = json.dumps(doc, allow_nan=False).encode()
    # Align chunks and meet the viewer's minimum file size even for a single face.
    data = data.ljust(max(1024, (len(data) + 3) & ~3))
    with path.open("wb") as out:
        out.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(data) + length, len(data), b"JSON"))
        out.write(data)
        out.write(struct.pack("<I4s", length, b"BIN\0"))
        out.write(xyz.tobytes())
        out.write(triangles.tobytes())
