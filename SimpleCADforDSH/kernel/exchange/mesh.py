from pathlib import Path

def _glb_bad(glb: Path) -> bool:
    """A viewable GLB is a few KB; an empty/tiny file is a broken export."""
    if not glb.is_file():
        return True
    try:
        return glb.stat().st_size < 1024
    except OSError:
        return True


def _export_glb_trimesh(shape, path: Path, tol: float = 0.001, ang: float = 0.1) -> bool:
    """Write a GLB via trimesh: one separate mesh per B-rep face so the in-page
    viewer can still pick/cluster individual faces. Reliable for shapes that the
    OCCT glTF writer cannot serialize (e.g. STEP-imported compounds)."""
    import numpy as np
    import trimesh

    meshes = []
    for face in shape.faces():
        try:
            fv, ft = face.tessellate(tol, ang)
        except Exception:
            continue
        if not ft:
            continue
        verts = np.array([[v.X, v.Y, v.Z] for v in fv], dtype=np.float64)
        faces = np.array(ft, dtype=np.int64)
        meshes.append(trimesh.Trimesh(vertices=verts, faces=faces, process=False))
    if not meshes:
        raise RuntimeError("tessellation produced no renderable faces")
    scene = trimesh.Scene({f"face_{i}": m for i, m in enumerate(meshes)})
    scene.export(str(path), file_type="glb")
    return True


def _export_glb(shape, path: Path, tol: float = 0.001, ang: float = 0.1) -> bool:
    """Export a GLB the viewer can render. One mesh PER B-rep FACE, so the in-page
    viewer picks/maps a whole face (planar AND curved) by its mesh — not a sliver.
    Falls back to the OCP step mesh writer, which keeps build123d mm/Z-up
    coordinates so they match the topology sidecar (build123d's glTF writer
    rescales to metres and adds a rotation node)."""
    try:
        return _export_glb_trimesh(shape, path, tol, ang)
    except Exception:
        from .step_mesh import write_step_mesh
        from uuid import uuid4

        tmp = path.with_name(f".{uuid4().hex}.tmp")
        try:
            write_step_mesh(shape, tmp)
            tmp.replace(path)
            return True
        finally:
            tmp.unlink(missing_ok=True)


def _shape_triangles(shape, tol: float = 0.001, ang: float = 0.1):
    """Collect every tessellated triangle (vertices + index triples) of a shape."""
    import numpy as np

    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []
    vcount = 0
    for face in shape.faces():
        try:
            fv, ft = face.tessellate(tol, ang)
        except Exception:
            continue
        if not fv or not ft:
            continue
        base = vcount
        for vtx in fv:
            verts.append((float(vtx.X), float(vtx.Y), float(vtx.Z)))
        for tri in ft:
            tris.append((base + int(tri[0]), base + int(tri[1]), base + int(tri[2])))
        vcount += len(fv)
    if not verts:
        raise RuntimeError("tessellation produced no vertices")
    return np.array(verts, dtype=np.float64), np.array(tris, dtype=np.int64)


