"""Conservative geometric references. Ambiguous or changed topology requires reselection."""
import math


def topology_descriptor(entity, owner):
    bounds = owner.bounding_box()
    size = bounds.size
    box = entity.bounding_box()
    points = [entity.center(), box.min, box.max]
    coords = []
    for point in points:
        for axis in ("X", "Y", "Z"):
            span = getattr(size, axis)
            coords.append((getattr(point, axis)-getattr(bounds.min, axis))/span if span > 1e-9 else 0)
    return {"kind": entity.geom_type.name, "coords": coords}


def resolve_topology(entities, refs, owner):
    descriptors = [topology_descriptor(e, owner) for e in entities]
    selected = []
    for ref in refs:
        scores = sorted(
            (max(abs(a-b) for a,b in zip(ref["coords"], d["coords"])),i)
            for i,d in enumerate(descriptors) if d["kind"] == ref["kind"]
        )
        if not scores or scores[0][0] > .025:
            raise ValueError("原拓扑已改变，请重新选择边或面")
        if len(scores)>1 and scores[1][0]-scores[0][0]<1e-5:
            raise ValueError("拓扑引用存在歧义，请重新选择")
        index = scores[0][1]
        if index in selected:
            raise ValueError("多个引用指向相同拓扑，请重新选择")
        selected.append(index)
    return selected


def validate_topology_refs(value):
    if not isinstance(value,list) or not value or len(value)>4096:
        raise ValueError("拓扑引用格式无效")
    for ref in value:
        if not isinstance(ref,dict) or not isinstance(ref.get("kind"),str):
            raise ValueError("拓扑引用类型无效")
        coords=ref.get("coords")
        if not isinstance(coords,list) or len(coords)!=9 or any(
            isinstance(v,bool) or not isinstance(v,(int,float)) or not math.isfinite(v) for v in coords
        ):
            raise ValueError("拓扑引用坐标无效")
    return value
