"""Generate standalone build123d operations from validated feature parameters."""


def profile_script(p, destination, cut=False):
    kind = p["shape"]
    x, y, z = (p[k] for k in "xyz")
    if kind == "box":
        x += p["length"]/2
        y += p["width"]/2
        sketch = f"Rectangle({p['length']},{p['width']})"
    elif kind == "ellipse":
        sketch = f"Ellipse({p['length']/2},{p['width']/2})"
    elif kind == "cylinder":
        sketch = f"Circle({p['diameter']/2})"
    else:
        vertices = [tuple(v) for v in p["vertices"]]
        sketch = f"Polygon(*{vertices!r}, align=None)"
    lines = [
        f"    outline = Pos({x},{y},{z}) * {sketch}",
        "    if not outline.is_valid or outline.area <= 1e-9:",
        '        raise ValueError("草图轮廓无效或自交")',
    ]
    if p.get("corner"):
        corner=p["corner"]
        size=corner["size"]
        lines.append("    face = outline.faces()[0]")
        if corner["mode"] == "fillet":
            lines.append(f"    outline = face.fillet_2d({size},face.vertices())")
        else:
            lines.append(f"    outline = face.chamfer_2d({size},{size},face.vertices())")
        lines.extend([
            "    if not outline.is_valid or outline.area <= 1e-9:",
            '        raise ValueError("圆角或倒角尺寸超出轮廓范围")',
        ])
    if p.get("revolve"):
        axis = p["revolve"]
        span = "Y" if axis == "X" else "X"
        lines.extend([
            "    bounds = outline.bounding_box()",
            f"    if bounds.min.{span} < -1e-7 and bounds.max.{span} > 1e-7:",
            '        raise ValueError("轮廓不能跨越旋转轴")',
            f"    tool = revolve(outline, axis=Axis.{axis}, revolution_arc={p['angle']})",
        ])
    else:
        h = p["height"]
        direction = p.get("direction","positive")
        offset = {"centered":-h/2,"negative":-h,"positive":0}[direction]
        if cut and p.get("through"):
            lines.extend([
                "    bounds = solid.bounding_box()",
                f"    start = bounds.min.Z - 1 - ({z})",
                "    depth = bounds.size.Z + 2",
            ])
        else:
            lines.append(f"    start, depth = {offset}, {h}")
        lines.append("    tool = extrude(Pos(0,0,start) * outline, amount=depth, dir=(0,0,1))")
    if cut:
        lines.extend([
            "    before = solid.volume",
            "    solid = solid - tool",
            "    if solid is None or len(solid.solids()) != 1 or before-solid.volume < 1e-6:",
            '        raise ValueError("切除须与目标相交并保留一个实体")',
        ])
    else:
        lines.append(f"    {destination} = tool")
    return lines


def pattern_script(feature):
    p = feature["params"]
    n, axis = p["count"], p["axis"]
    if feature["type"] == "linear":
        step = [0.0]*3
        step["XYZ".index(axis)] = p["pitch"]
        expr = f"Pos(*[i*v for v in {step!r}]) * solid"
    else:
        angle = p["angle"]
        step = angle/(n if abs(angle)==360 else n-1)
        center = tuple(p[k] for k in "xyz")
        expr = f"solid.rotate(Axis({center!r},Axis.{axis}.direction),i*{step!r})"
    return [
        f"    for i in range(1,{n}):",
        f"        bodies[{feature['id']!r}+':'+str(i)] = {expr}",
    ]
