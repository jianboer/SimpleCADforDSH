from .properties import _shape_facts


def describe_topology(shape, stem: str, counts=None) -> dict:
    """Map B-rep entities to the matching GLB triangle ranges."""
    def _vec(v):
        return [float(v.X), float(v.Y), float(v.Z)]

    owners = {}
    edge_owners = {}
    local_faces = {}
    for key, child in zip(getattr(shape, "document_ids", []), getattr(shape, "children", [])):
        owners.update((face, key) for face in child.faces())
        local_faces.update((face, index) for index,face in enumerate(child.faces()))
        edge_owners.update((edge,(key,index)) for index,edge in enumerate(child.edges()))
    faces = []
    ranges = []
    cursor = 0
    for i, face in enumerate(shape.faces()):
        try:
            geom = face.geom_type
            ftype = geom.name if hasattr(geom, "name") else (type(geom).__name__ if geom is not None else "Unknown")
        except Exception:
            ftype = "Unknown"
        try:
            nrm = _vec(face.normal_at(face.center()))
        except Exception:
            nrm = [0.0, 0.0, 0.0]
        try:
            ctr = _vec(face.center())
        except Exception:
            ctr = [0.0, 0.0, 0.0]
        try:
            area = float(face.area)
        except Exception:
            area = 0.0
        # Number of tessellated triangles for THIS face => the [start,count) range of
        # its triangles in the per-face GLB (faces are emitted in shape.faces() order).
        try:
            count = counts[i] if counts is not None else len(face.tessellate(0.001, 0.1)[1])
        except Exception:
            count = 0
        ranges.append({"id": i, "start": cursor, "count": count})
        cursor += count
        faces.append({"id": i, "body": owners.get(face, "@main"), "localIndex": local_faces.get(face,i), "type": ftype, "normal": nrm, "area": round(area, 4), "centroid": [round(x, 4) for x in ctr]})
    vertex_owners={}
    for key,child in zip(getattr(shape,"document_ids",[]),getattr(shape,"children",[])):
        vertex_owners.update((v,(key,i)) for i,v in enumerate(child.vertices()))
    vertices=[{"id":i,"body":vertex_owners.get(v,("@main",i))[0],
        "localIndex":vertex_owners.get(v,("@main",i))[1],
        "point":[float(v.X),float(v.Y),float(v.Z)]} for i,v in enumerate(shape.vertices())]
    edges = []
    try:
        edge_list = shape.edges()
    except Exception:
        edge_list = []
    for i, edge in enumerate(edge_list):
        try:
            geom = edge.geom_type
            etype = geom.name if hasattr(geom, "name") else type(geom).__name__
        except Exception:
            etype = "Unknown"
        from OCP.BRepAdaptor import BRepAdaptor_Curve
        from OCP.GCPnts import GCPnts_QuasiUniformDeflection
        curve = BRepAdaptor_Curve(edge.wrapped)
        sampler = GCPnts_QuasiUniformDeflection(curve, 0.01)
        if not sampler.IsDone():
            raise ValueError("边离散失败，无法可靠选择")
        points = [[float(p.X()),float(p.Y()),float(p.Z())]
                  for p in (sampler.Value(j) for j in range(1,sampler.NbPoints()+1))]
        try:
            length = float(edge.length)
        except Exception:
            length = 0.0
        record = {"id": i, "body": edge_owners.get(edge,("@main",i))[0], "localIndex": edge_owners.get(edge,("@main",i))[1], "type": etype, "length": round(length, 4), "points": points}
        if etype == "CIRCLE":
            record["radius"] = round(float(edge.radius), 6)
        edges.append(record)
    return {"name": stem, "facts": _shape_facts(shape), "faces": faces, "edges": edges, "vertices":vertices, "ranges": ranges, "triangleCount": cursor}
