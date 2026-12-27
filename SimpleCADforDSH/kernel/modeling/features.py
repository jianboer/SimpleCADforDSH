"""FreeCAD-style feature model: an ordered feature list evaluated into one solid.

Model file: models/<name>.model.json
History file: models/<name>.history.json

The generated .step.py is the single source of truth for geometry: every
mutation renders that script and evaluates it before touching files on disk,
so a failed edit leaves the previous model intact.
"""

from __future__ import annotations

from artifacts import artifact_path, model_file
from geometry import topology_refs
from . import operations
import copy
import json
import math
import re
from pathlib import Path
from typing import Any

MODEL_VERSION = 1
FEATURE_TYPES = ("base", "sketch", "pad", "hole", "boolean", "fillet", "chamfer", "primitive", "body", "move", "rotate", "scale", "mirror", "linear", "polar", "shell", "pocket", "profile")
PLANES = ("XY", "XZ", "YZ")
DIRECTIONS = ("centered", "positive", "negative")
OPERATIONS = ("union", "subtract", "intersect")
SHAPES = ("box", "cylinder")
HISTORY_LIMIT = 30
MAX_DIM = 10000.0
MODELS_DIR = Path(__file__).resolve().parents[2] / "models"


def model_path(models_dir: Path, stem: str) -> Path:
    return artifact_path(models_dir, f"{stem}.model.json")


def history_path(models_dir: Path, stem: str) -> Path:
    return artifact_path(models_dir, f"{stem}.history.json")


def load_model(models_dir: Path, stem: str) -> dict[str, Any] | None:
    path = model_path(models_dir, stem)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ValueError(f"特征模型文件损坏：{exc}") from exc
    if not isinstance(data, dict) or not isinstance(data.get("features"), list):
        raise ValueError("特征模型文件格式无效")
    return data


def save_model(models_dir: Path, stem: str, model: dict[str, Any]) -> None:
    path = model_path(models_dir, stem)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(model, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load_history(models_dir: Path, stem: str) -> dict[str, list[dict[str, Any]]]:
    path = history_path(models_dir, stem)
    if not path.is_file():
        return {"past": [], "future": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"past": [], "future": []}
    past = data.get("past") if isinstance(data, dict) else None
    future = data.get("future") if isinstance(data, dict) else None
    return {
        "past": [item for item in past if isinstance(item, dict)] if isinstance(past, list) else [],
        "future": [item for item in future if isinstance(item, dict)] if isinstance(future, list) else [],
    }


def save_history(models_dir: Path, stem: str, history: dict[str, list[dict[str, Any]]]) -> None:
    model_file(models_dir, f"{stem}.history.json").write_text(
        json.dumps(history, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def _num(value: Any, label: str, positive: bool = True) -> float:
    if isinstance(value, bool) or value is None or value == "":
        raise ValueError(f"{label} 必须是数字")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} 必须是数字") from None
    if not math.isfinite(number):
        raise ValueError(f"{label} 必须是有限数字")
    if positive and number <= 0:
        raise ValueError(f"{label} 必须大于 0")
    if abs(number) > MAX_DIM:
        raise ValueError(f"{label} 超出允许范围")
    return float(number)


def _enum(value: Any, options: tuple[str, ...], label: str) -> str:
    if not isinstance(value, str) or value not in options:
        raise ValueError(f"{label} 只能是 {' / '.join(options)}")
    return value


def _edges(value: Any) -> list[int]:
    if not isinstance(value, list) or not value:
        raise ValueError("请至少选择一条边")
    out: list[int] = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int) or item < 0:
            raise ValueError("边编号必须是非负整数")
        if item not in out:
            out.append(item)
    return out


def validate_feature(feature: Any) -> dict[str, Any]:
    if not isinstance(feature, dict):
        raise ValueError("特征格式无效")
    ftype = _enum(feature.get("type"), FEATURE_TYPES, "特征类型")
    params = feature.get("params")
    if not isinstance(params, dict):
        raise ValueError("特征参数格式无效")
    cleaned: dict[str, Any] = {}
    if ftype == "base":
        code = params.get("code")
        step = params.get("step")
        if isinstance(code, str) and code.strip():
            cleaned["code"] = code
            stored = params.get("params") or {}
            if not isinstance(stored, dict):
                raise ValueError("基体参数格式无效")
            labels = {"length": "长度", "width": "宽度", "height": "厚度", "hole_d": "中心孔直径"}
            numbers = {}
            for key, label in labels.items():
                if stored.get(key) not in (None, ""):
                    numbers[key] = _num(stored[key], label)
            if numbers:
                cleaned["params"] = numbers
        elif isinstance(step, str) and step.strip():
            if Path(step).name != step:
                raise ValueError("基体 STEP 名称无效")
            cleaned["step"] = step
        else:
            raise ValueError("基体特征需要 code 或 step")
    elif ftype == "profile":
        cleaned = validate_feature({"type":"primitive","params":{**params,"sketched":True,"height":1}})["params"]
    elif ftype in ("primitive","body","pocket") and params.get("profile_ref"):
        cleaned["profile_ref"] = str(params["profile_ref"])
        if params.get("revolve"):
            cleaned["revolve"] = _enum(params["revolve"],("X","Y"),"旋转轴")
            cleaned["angle"] = _num(params.get("angle"),"角度")
            if cleaned["angle"]>360:
                raise ValueError("旋转角度不能超过360")
        else:
            cleaned["height"] = _num(params.get("height",1),"高度")
            cleaned["direction"] = _enum(params.get("direction","positive"),DIRECTIONS,"方向")
            cleaned["through"] = ftype=="pocket" and params.get("through") is True
    elif ftype in ("linear","polar"):
        count = _num(params.get("count"),"数量")
        if not count.is_integer() or not 2 <= count <= 100:
            raise ValueError("阵列总数需为 2 至 100 的整数")
        cleaned["count"] = int(count)
        cleaned["axis"] = _enum(params.get("axis"), ("X","Y","Z"), "阵列轴")
        if ftype == "linear":
            pitch = _num(params.get("pitch"),"间距",False)
            if pitch == 0:
                raise ValueError("间距不能为零")
            cleaned["pitch"] = pitch
        else:
            angle = _num(params.get("angle"),"角度",False)
            if not 0 < abs(angle) <= 360:
                raise ValueError("圆周角度须非零且不超过 360°")
            cleaned["angle"] = angle
            for k in "xyz":
                cleaned[k] = _num(params.get(k,0),k,False)
    elif ftype == "shell":
        face = _num(params.get("face"),"开口面",False)
        if face < 0 or not face.is_integer():
            raise ValueError("请选择开口面")
        cleaned.update(face=int(face),thickness=_num(params.get("thickness"),"壁厚"))
    elif ftype == "pocket" or (ftype in ("primitive","body") and (params.get("sketched") or params.get("shape")=="ellipse")):
        shape = _enum(params.get("shape"), ("box","cylinder","ellipse","polygon"),"草图类型")
        cleaned.update(shape=shape,sketched=True)
        for k in "xyz":
            cleaned[k] = _num(params.get(k,0),k,False)
        if shape == "polygon":
            polygon = validate_feature({"type":"primitive","params":{"shape":"polygon","height":1,"vertices":params.get("vertices")}})
            cleaned["vertices"] = polygon["params"]["vertices"]
        elif shape == "cylinder":
            cleaned["diameter"] = _num(params.get("diameter"),"直径")
        else:
            cleaned["length"] = _num(params.get("length"),"长度")
            cleaned["width"] = _num(params.get("width"),"宽度")
        if params.get("revolve"):
            cleaned["revolve"] = _enum(params["revolve"],("X","Y"),"旋转轴")
            cleaned["angle"] = _num(params.get("angle"),"旋转角度")
            if cleaned["angle"]>360:
                raise ValueError("旋转角度不能超过 360°")
        else:
            cleaned["through"] = ftype=="pocket" and params.get("through") is True
            cleaned["height"] = _num(params.get("height",1) if cleaned["through"] else params.get("height"),"高度")
            cleaned["direction"] = _enum(params.get("direction","positive"),DIRECTIONS,"方向")
    elif ftype in ("primitive","body") and params.get("shape") == "polygon":
        vertices = params.get("vertices")
        if not isinstance(vertices,list) or not 3 <= len(vertices) <= 1024:
            raise ValueError("轮廓需要 3 至 1024 个顶点")
        if any(not isinstance(pt,list) or len(pt)!=2 for pt in vertices):
            raise ValueError("顶点需要 XY 坐标")
        points = [[_num(v,"坐标",False) for v in pt] for pt in vertices]
        if len(set(map(tuple,points))) != len(points):
            raise ValueError("轮廓存在重复顶点")
        cleaned.update(shape="polygon",vertices=points,height=_num(params.get("height"),"高度"))
        for k in "xyz":
            cleaned[k] = _num(params.get(k,0),k,False)
    elif ftype == "primitive":
        shape = _enum(params.get("shape"), ("sphere", "cone", "torus"), "实体")
        d = _num(params.get("diameter"), "直径")
        cleaned.update(shape=shape, diameter=d)
        if shape == "cone":
            cleaned["height"] = _num(params.get("height"), "高度")
            top = _num(params.get("secondary", 0), "顶径", False)
            if top < 0 or top == d:
                raise ValueError("顶径需非负且与底径不同")
            cleaned["secondary"] = top
        if shape == "torus":
            tube = _num(params.get("secondary"), "管径")
            if tube >= d:
                raise ValueError("管径必须小于中心圆直径")
            cleaned["secondary"] = tube
    elif ftype == "move":
        cleaned = {k: _num(params.get(k, 0), k, False) for k in "xyz"}
    elif ftype == "rotate":
        cleaned["axis"] = _enum(params.get("axis"), ("X", "Y", "Z"), "旋转轴")
        cleaned["angle"] = _num(params.get("angle"), "角度", False)
    elif ftype == "scale":
        cleaned["factor"] = _num(params.get("factor"), "比例")
    elif ftype == "mirror":
        cleaned["plane"] = _enum(params.get("plane"), PLANES, "镜像平面")
    elif ftype == "sketch":
        profile = _enum(params.get("profile"), ("rectangle", "circle"), "轮廓类型")
        cleaned["profile"] = profile
        cleaned["plane"] = _enum(params.get("plane", "XY"), PLANES, "草图平面")
        cleaned["offset"] = _num(params.get("offset", 0), "草图偏移", positive=False)
        if profile == "rectangle":
            cleaned["length"] = _num(params.get("length"), "长度")
            cleaned["width"] = _num(params.get("width"), "宽度")
        else:
            cleaned["diameter"] = _num(params.get("diameter"), "直径")
    elif ftype == "pad":
        cleaned["height"] = _num(params.get("height"), "拉伸高度")
        cleaned["direction"] = _enum(params.get("direction", "centered"), DIRECTIONS, "拉伸方向")
        if params.get("sketch"):
            if not isinstance(params["sketch"], str):
                raise ValueError("草图引用无效")
            cleaned["sketch"] = params["sketch"]
    elif ftype == "hole":
        cleaned["diameter"] = _num(params.get("diameter"), "孔径")
        depth = params.get("depth", "through")
        cleaned["depth"] = "through" if depth == "through" else _num(depth, "孔深")
        cleaned["x"] = _num(params.get("x", 0), "孔位 X", positive=False)
        cleaned["y"] = _num(params.get("y", 0), "孔位 Y", positive=False)
    elif ftype == "body":
        shape = _enum(params.get("shape"), ("box","cylinder","cone","sphere","torus"), "实体")
        cleaned["shape"] = shape
        for k in "xyz":
            cleaned[k] = _num(params.get(k, 0), k, False)
        if shape == "box":
            for k in ("length","width","height"):
                cleaned[k] = _num(params.get(k), k)
        elif shape == "cylinder":
            cleaned["diameter"] = _num(params.get("diameter"), "直径")
            cleaned["height"] = _num(params.get("height"), "高度")
        else:
            cleaned.update(validate_feature({"type":"primitive","params":params})["params"])
        if shape in ("cylinder","cone"):
            cleaned["axis"] = _enum(params.get("axis","Z"), ("X","Y","Z"), "轴向")
    elif ftype == "boolean" and params.get("tool"):
        cleaned["operation"] = _enum(params.get("operation"), OPERATIONS, "布尔运算")
        cleaned["tool"] = str(params["tool"])
    elif ftype == "boolean":
        cleaned["operation"] = _enum(params.get("operation", "union"), OPERATIONS, "布尔运算")
        shape = _enum(params.get("shape", "box"), SHAPES, "工具体形状")
        cleaned["shape"] = shape
        if shape == "box":
            cleaned["length"] = _num(params.get("length"), "工具体长度")
            cleaned["width"] = _num(params.get("width"), "工具体宽度")
            cleaned["height"] = _num(params.get("height"), "工具体高度")
        else:
            cleaned["diameter"] = _num(params.get("diameter"), "工具体直径")
            cleaned["height"] = _num(params.get("height"), "工具体高度")
        cleaned["x"] = _num(params.get("x", 0), "工具体 X", positive=False)
        cleaned["y"] = _num(params.get("y", 0), "工具体 Y", positive=False)
        cleaned["z"] = _num(params.get("z", 0), "工具体 Z", positive=False)
    elif ftype == "fillet":
        cleaned["radius"] = _num(params.get("radius"), "圆角半径")
        cleaned["edges"] = _edges(params.get("edges"))
    elif ftype == "chamfer":
        cleaned["distance"] = _num(params.get("distance"), "倒角距离")
        cleaned["edges"] = _edges(params.get("edges"))
    if cleaned.get("sketched") and params.get("corner"):
        corner=params["corner"]
        if cleaned["shape"] not in ("box","polygon") or not isinstance(corner,dict):
            raise ValueError("圆角倒角需要矩形或折线轮廓")
        cleaned["corner"]={"mode":_enum(corner.get("mode"),("fillet","chamfer"),"类型"),"size":_num(corner.get("size"),"尺寸")}
    if ftype in ("move","rotate","scale","mirror","boolean","linear","polar","pocket","fillet","chamfer","shell") and params.get("target"):
        cleaned["target"] = str(params["target"])
    if ftype == "boolean" and cleaned.get("tool") and params.get("keep") is True:
        cleaned["keep"] = True
    if ftype in ("fillet","chamfer","shell") and params.get("topology_refs"):
        cleaned["topology_refs"] = topology_refs.validate_topology_refs(params["topology_refs"])
    out = {
        "id": str(feature.get("id") or ""),
        "type": ftype,
        "params": cleaned,
    }
    if isinstance(feature.get("name"), str) and feature["name"].strip():
        out["name"] = feature["name"].strip()
    status = feature.get("status")
    if status in ("ok", "error"):
        out["status"] = status
    return out


def next_feature_id(features: list[dict[str, Any]]) -> str:
    used = {str(item.get("id") or "") for item in features}
    index = len(features) + 1
    while f"f{index}" in used:
        index += 1
    return f"f{index}"


def validate_model(model: Any) -> dict[str, Any]:
    if not isinstance(model, dict) or not isinstance(model.get("features"), list):
        raise ValueError("特征模型格式无效")
    raw_features = model["features"]
    if not raw_features:
        raise ValueError("模型至少需要一个特征")
    features: list[dict[str, Any]] = []
    seen: set[str] = set()
    has_solid = False
    bodies = set()
    for index, raw in enumerate(raw_features):
        feature = validate_feature(raw)
        fid = feature["id"] or next_feature_id(features)
        if fid == "@main" or ":" in fid:
            raise ValueError("特征编号不能使用保留标识 @main")
        if fid in seen:
            raise ValueError(f"特征编号重复：{fid}")
        feature["id"] = fid
        seen.add(fid)
        ftype = feature["type"]
        if ftype == "base":
            if index != 0:
                raise ValueError("基体特征只能位于特征树开头")
            if any(item["type"] == "base" for item in features):
                raise ValueError("只能有一个基体特征")
            has_solid = True
        elif ftype == "primitive":
            if any(f["type"] not in ("profile","sketch") for f in features):
                raise ValueError("基本体必须位于实体特征开头")
            has_solid = True
        elif ftype == "pad":
            sketch_id = feature["params"].get("sketch")
            earlier = [f for f in features if f["type"] == "sketch"]
            if sketch_id:
                if not any(f["id"] == sketch_id for f in earlier):
                    raise ValueError(f"拉伸引用的草图不存在：{sketch_id}")
            elif not earlier:
                raise ValueError("拉伸需要先创建草图")
            has_solid = True
        elif ftype not in ("sketch","profile") and not has_solid:
            raise ValueError("实体操作需要先通过草图拉伸创建实体")
        ref = feature["params"].get("profile_ref")
        if ref and not any(f["id"]==ref and f["type"]=="profile" for f in features):
            raise ValueError("引用的草图不存在或位于当前特征之后")
        target = feature["params"].get("target")
        if target and target not in bodies:
            raise ValueError("目标实体不存在或已被合并")
        if ftype in ("linear","polar"):
            bodies.update(f"{fid}:{i}" for i in range(1,feature["params"]["count"]))
        if ftype == "body":
            bodies.add(fid)
        if ftype == "boolean" and "tool" in feature["params"]:
            tool = feature["params"]["tool"]
            if tool == target:
                raise ValueError("目标和工具不能是同一个实体")
            if tool not in bodies and not (tool == "@main" and target):
                raise ValueError("工具体不存在或已参与布尔运算")
            if not feature["params"].get("keep"):
                bodies.remove(target if tool == "@main" else tool)
        features.append(feature)
    return {
        "version": MODEL_VERSION,
        "name": str(model.get("name") or ""),
        "units": "mm",
        "features": features,
    }


def build_model(name: str, features: list[dict[str, Any]]) -> dict[str, Any]:
    return validate_model({"name": name, "features": features})


def _sketch_dims(sketch: dict[str, Any]) -> tuple[float | None, float | None]:
    p = sketch.get("params") or {}
    if p.get("profile") == "rectangle":
        return p.get("length"), p.get("width")
    diameter = p.get("diameter")
    return diameter, diameter


def summary(model: dict[str, Any] | None) -> dict[str, float]:
    if not model or not isinstance(model.get("features"), list):
        return {}
    features = model["features"]
    if features and isinstance(features[0], dict) and features[0].get("type") == "base":
        stored = (features[0].get("params") or {}).get("params") or {}
        if isinstance(stored, dict):
            return {
                key: float(stored[key])
                for key in ("length", "width", "height", "hole_d")
                if isinstance(stored.get(key), (int, float)) and not isinstance(stored.get(key), bool)
            }
        return {}
    out: dict[str, float] = {}
    for feature in model["features"]:
        if not isinstance(feature, dict):
            continue
        p = feature.get("params") or {}
        ftype = feature.get("type")
        if ftype == "sketch" and "length" not in out:
            length, width = _sketch_dims(feature)
            if length and width:
                out["length"] = float(length)
                out["width"] = float(width)
        elif ftype == "pad" and "height" not in out and p.get("height"):
            out["height"] = float(p["height"])
        elif ftype == "hole" and "hole_d" not in out and p.get("diameter"):
            out["hole_d"] = float(p["diameter"])
    return out


def _lit(value: float | int | str) -> str:
    return repr(value)


def _resolve_sketch(features: list[dict[str, Any]], index: int, pad: dict[str, Any]) -> dict[str, Any]:
    sketch_id = pad["params"].get("sketch")
    if sketch_id:
        for item in features[:index]:
            if item["id"] == sketch_id and item["type"] == "sketch":
                return item
        raise ValueError(f"拉伸引用的草图不存在：{sketch_id}")
    for item in reversed(features[:index]):
        if item["type"] == "sketch":
            return item
    raise ValueError("拉伸需要先创建草图")


def render_script(model: dict[str, Any]) -> str:
    prepared = validate_model(model)
    features = prepared["features"]
    base = features[0] if features and features[0]["type"] == "base" else None
    params = summary(prepared)
    lines = ["from build123d import *", ""]
    # Embed the reference resolver so saved scripts remain standalone.
    lines.append(Path(topology_refs.__file__).read_text(encoding="utf-8-sig"))
    start_index = 0
    has_solid = False
    if base is not None:
        start_index = 1
        has_solid = True
        if base["params"].get("code"):
            code = base["params"]["code"].replace("\r\n", "\n")
            renamed, count = re.subn(r"(?m)^def\s+gen_step\s*\(", "def _base_step(", code, count=1)
            if count == 0:
                raise ValueError("基体脚本缺少 gen_step()")
            lines.append(renamed.rstrip())
        else:
            step = base["params"]["step"]
            lines.extend([
                "from pathlib import Path",
                "",
                "def _base_step():",
                f"    shape = import_step(str(Path(__file__).parent / {step!r}))",
                "    solids = shape.solids()",
                "    return solids[0] if len(solids) == 1 else shape",
            ])
        lines.extend(["", "def gen_step():", "    solid = _base_step()"])
    else:
        keys = [key for key in ("length", "width", "height", "hole_d") if key in params]
        params_src = ", ".join(f'"{key}": {_lit(float(params[key]))}' for key in keys)
        lines.extend([f"PARAMS = {{{params_src}}}", "", "def gen_step():", "    solid = None"])
    lines.extend([
        "    def _place(shape, plane, offset):",
        "        placed = Pos(0, 0, offset) * shape",
        '        if plane == "XZ":',
        "            return Rot(90, 0, 0) * placed",
        '        if plane == "YZ":',
        "            return Rot(0, 90, 0) * placed",
        "        return placed",
    ])
    lines.append("    bodies = {}")
    counter = 0
    for index, feature in enumerate(features):
        if index < start_index:
            continue
        ftype = feature["type"]
        p = feature["params"]
        if ftype in ("sketch","profile"):
            continue
        if p.get("profile_ref"):
            source = next(f for f in features[:index] if f["id"]==p["profile_ref"])
            p = {**source["params"], **p}
        counter += 1
        n = counter
        if p.get("target"):
            lines.append(f"    _primary = solid")
            lines.append(f"    solid = bodies[{p['target']!r}]")
        if ftype in ("linear","polar","shell","pocket") or p.get("sketched"):
            if ftype in ("linear","polar"):
                lines.extend(operations.pattern_script(feature))
            elif ftype == "shell":
                lines.extend([
                    f"    opening = solid.faces()[resolve_topology(solid.faces(), {p.get('topology_refs')!r}, solid)[0]]" if p.get("topology_refs") else f"    opening = solid.faces()[{p['face']}]",
                    f"    solid = offset(solid, amount=-{p['thickness']}, openings=opening)",
                    "    if solid is None or not solid.is_valid or len(solid.solids()) != 1:",
                    '        raise ValueError("抽壳失败，请减小壁厚或更换开口面")',
                ])
            else:
                dest = "solid" if ftype=="primitive" else f"bodies[{feature['id']!r}]"
                lines.extend(operations.profile_script(p,dest,ftype=="pocket"))
                has_solid = True
            if p.get("target"):
                lines.append(f"    bodies[{p['target']!r}], solid = solid, _primary")
            continue
        if ftype in ("primitive","body") and p["shape"] == "polygon":
            vertices = [tuple(pt) for pt in p["vertices"]]
            lines.append(f"    outline = Polygon(*{vertices!r}, align=None)")
            lines.append("    if not outline.is_valid or outline.area <= 1e-9:")
            lines.append('        raise ValueError("轮廓无效或自交")')
            target = "solid" if ftype == "primitive" else f"bodies[{feature['id']!r}]"
            lines.append(f"    {target} = Pos({p['x']},{p['y']},{p['z']}) * extrude(outline, amount={p['height']}, dir=(0,0,1))")
            has_solid = True
            continue
        if ftype == "body":
            x, y, z = (p[k] for k in "xyz")
            shape = p["shape"]
            r = p.get("diameter", 0)/2
            h = p.get("height", 0)
            if shape == "box":
                a,b = p["length"],p["width"]
                expr = f"Box({a},{b},{h})"
                x,y,z = x+a/2,y+b/2,z+h/2
            elif shape in ("cylinder","cone"):
                expr = f"Cylinder({r},{h})" if shape=="cylinder" else f"Cone({r},{p['secondary']/2},{h})"
                rotation = {"X":"Rot(0,90,0)", "Y":"Rot(-90,0,0)", "Z":"Rot(0,0,0)"}[p["axis"]]
                expr = f"{rotation} * Pos(0,0,{h/2}) * {expr}"
            elif shape == "sphere":
                expr = f"Sphere({r})"
            else:
                expr = f"Torus({r},{p['secondary']/2})"
            lines.append(f"    bodies[{feature['id']!r}] = Pos({x},{y},{z}) * {expr}")
            continue
        if ftype == "primitive":
            r = p["diameter"] / 2
            if p["shape"] == "sphere":
                expr = f"Sphere({r})"
            elif p["shape"] == "cone":
                expr = f"Cone({r}, {p['secondary']/2}, {p['height']})"
            else:
                expr = f"Torus({r}, {p['secondary']/2})"
            lines.append(f"    solid = {expr}")
            has_solid = True
            continue
        if ftype in ("move", "rotate", "scale", "mirror"):
            if ftype == "move":
                expr = f"Pos({p['x']}, {p['y']}, {p['z']}) * solid"
            elif ftype == "rotate":
                expr = f"solid.rotate(Axis.{p['axis']}, {p['angle']})"
            elif ftype == "scale":
                expr = f"solid.scale({p['factor']}, about=(0, 0, 0))"
            else:
                expr = f"solid.mirror(Plane.{p['plane']})"
            lines.append(f"    solid = {expr}")
            if p.get("target"):
                lines.append(f"    bodies[{p['target']!r}], solid = solid, _primary")
            continue
        if ftype == "pad":
            sketch = _resolve_sketch(features, index, feature)
            sp = sketch["params"]
            height = float(p["height"])
            direction = p["direction"]
            shift = 0.0 if direction == "centered" else (height / 2.0 if direction == "positive" else -height / 2.0)
            local_z = float(sp["offset"]) + shift
            if sp["profile"] == "rectangle":
                base = f"Box({_lit(float(sp['length']))}, {_lit(float(sp['width']))}, {_lit(height)})"
            else:
                base = f"Cylinder({_lit(float(sp['diameter']) / 2.0)}, {_lit(height)})"
            lines.append(f"    _pad_{n} = _place({base}, {_lit(sp['plane'])}, {_lit(local_z)})")
            if not has_solid:
                lines.append(f"    solid = _pad_{n}")
                has_solid = True
            else:
                lines.append(f"    solid = solid + _pad_{n}")
            continue
        if ftype == "hole":
            diameter = float(p["diameter"])
            depth = p["depth"]
            x, y = float(p["x"]), float(p["y"])
            lines.append(f"    _bb_{n} = solid.bounding_box()")
            lines.append(f"    _z0_{n} = _bb_{n}.min.Z")
            lines.append(f"    _z1_{n} = _bb_{n}.max.Z")
            lines.append(f"    _h_{n} = _z1_{n} - _z0_{n}")
            if depth == "through":
                lines.append(f"    _tool_{n} = Cylinder({_lit(diameter / 2.0)}, _h_{n} + 2.0)")
                lines.append(
                    f"    _tool_{n} = Pos({_lit(x)}, {_lit(y)}, (_z0_{n} + _z1_{n}) / 2.0) * _tool_{n}"
                )
            else:
                lines.append(f"    _d_{n} = min({_lit(float(depth))}, _h_{n})")
                lines.append(f"    _tool_{n} = Cylinder({_lit(diameter / 2.0)}, _d_{n})")
                lines.append(
                    f"    _tool_{n} = Pos({_lit(x)}, {_lit(y)}, _z1_{n} - _d_{n} / 2.0) * _tool_{n}"
                )
            lines.append(f"    _before_{n} = float(solid.volume)")
            lines.append(f"    solid = solid - _tool_{n}")
            lines.append(f"    if solid is None or abs(float(solid.volume) - _before_{n}) < 1e-6:")
            lines.append('        raise ValueError("孔参数无效：未与实体相交")')
            continue
        if ftype == "boolean":
            if "tool" in p:
                ref = "_primary" if p["tool"] == "@main" else f"bodies[{p['tool']!r}]"
                lines.append(f"    _tool_{n} = {ref}")
                if not p.get("keep"):
                    removed = p["target"] if p["tool"] == "@main" else p["tool"]
                    lines.append(f"    del bodies[{removed!r}]")
            elif p["shape"] == "box":
                base = f"Box({_lit(float(p['length']))}, {_lit(float(p['width']))}, {_lit(float(p['height']))})"
            else:
                base = f"Cylinder({_lit(float(p['diameter']) / 2.0)}, {_lit(float(p['height']))})"
            if "tool" not in p:
                lines.append(
                    f"    _tool_{n} = Pos({_lit(float(p['x']))}, {_lit(float(p['y']))}, {_lit(float(p['z']))}) * {base}"
                )
            lines.append(f"    _volume_{n} = float(solid.volume)")
            symbol = {"union": "+", "subtract": "-", "intersect": "&"}[p["operation"]]
            lines.append(f"    solid = solid {symbol} _tool_{n}")
            if p["operation"] == "subtract":
                lines.append(f"    if solid is not None and abs(float(solid.volume)-_volume_{n}) < 1e-6:")
                lines.append('        raise ValueError("工具体与主体没有重叠")')
            lines.append(f"    if solid is None or float(solid.volume) <= 1e-6:")
            lines.append('        raise ValueError("布尔运算失败：结果为空")')
            lines.append("    if len(solid.solids()) != 1:")
            lines.append('        raise ValueError("布尔结果不是单个实体，请调整工具体的位置或尺寸")')
            if p.get("target") and (p.get("tool") != "@main" or p.get("keep")):
                lines.append(f"    bodies[{p['target']!r}], solid = solid, _primary")
            continue
        if ftype in ("fillet", "chamfer"):
            edges = list(p["edges"])
            lines.append(f"    _edges_{n} = solid.edges()")
            if p.get("topology_refs"):
                lines.append(f"    _sel_{n} = resolve_topology(_edges_{n}, {p['topology_refs']!r}, solid)")
            else:
                lines.append(f"    _sel_{n} = {edges!r}")
            lines.append(f"    if any(i < 0 or i >= len(_edges_{n}) for i in _sel_{n}):")
            lines.append('        raise ValueError("边编号超出范围")')
            lines.append(f"    _size_{n} = solid.bounding_box().size")
            if ftype == "fillet":
                radius = float(p["radius"])
                lines.append(f"    if {_lit(radius)} >= min(_size_{n}.X, _size_{n}.Y, _size_{n}.Z):")
                lines.append('        raise ValueError("圆角半径过大，模型保持不变")')
                lines.append(f"    solid = solid.fillet({_lit(radius)}, [_edges_{n}[i] for i in _sel_{n}])")
            else:
                distance = float(p["distance"])
                lines.append(f"    if {_lit(distance)} >= min(_size_{n}.X, _size_{n}.Y, _size_{n}.Z):")
                lines.append('        raise ValueError("倒角距离过大，模型保持不变")')
                lines.append(f"    solid = solid.chamfer({_lit(distance)}, None, [_edges_{n}[i] for i in _sel_{n}])")
            if p.get("target"):
                lines.append(f"    bodies[{p['target']!r}], solid = solid, _primary")
            continue
        raise ValueError(f"未知特征类型：{ftype}")
    lines.extend([
        "    if not bodies:",
        "        return solid",
        "    assembly = Compound(children=[solid, *bodies.values()])",
        "    assembly.document_ids = ['@main', *bodies]",
        "    return assembly",
    ])
    return "\n".join(lines) + "\n"


def evaluate_model(model: dict[str, Any], models_dir: Path | None = None):
    prepared = validate_model(model)
    source = render_script(prepared)
    base_dir = Path(models_dir) if models_dir is not None else MODELS_DIR
    script_name = f"{prepared.get('name') or 'model'}.step.py"
    namespace: dict[str, Any] = {"__name__": "simplecadfordsh_feature_model", "__file__": str(artifact_path(base_dir, script_name))}
    try:
        exec(compile(source, "<feature-model>", "exec"), namespace)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"几何构建失败：{type(exc).__name__}: {exc}") from exc
    try:
        shape = namespace["gen_step"]()
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"几何构建失败：{type(exc).__name__}: {exc}") from exc
    if shape is None or shape.wrapped is None:
        raise ValueError("几何构建失败：结果为空")
    from OCP.BRepCheck import BRepCheck_Analyzer
    if not BRepCheck_Analyzer(shape.wrapped, True).IsValid():
        raise ValueError("几何拓扑无效，已保留原模型")
    solids = shape.solids()
    if not solids or any(not math.isfinite(float(s.volume)) or float(s.volume)<=1e-9 for s in solids):
        raise ValueError("几何结果没有有效的正体积实体")
    return shape


def add_feature(model: dict[str, Any], feature: Any) -> dict[str, Any]:
    next_model = copy.deepcopy(validate_model(model))
    raw = copy.deepcopy(feature)
    if not isinstance(raw, dict):
        raise ValueError("特征格式无效")
    if not raw.get("id"):
        raw["id"] = next_feature_id(next_model["features"])
    next_model["features"].append(raw)
    return validate_model(next_model)


def update_feature(model: dict[str, Any], feature_id: str, payload: Any) -> dict[str, Any]:
    next_model = copy.deepcopy(validate_model(model))
    target = None
    for feature in next_model["features"]:
        if feature["id"] == feature_id:
            target = feature
            break
    if target is None:
        raise ValueError(f"未找到特征：{feature_id}")
    if not isinstance(payload, dict):
        raise ValueError("特征参数格式无效")
    updates = payload.get("params") if isinstance(payload.get("params"), dict) else payload
    merged = {**target["params"], **updates}
    selector = "face" if target["type"]=="shell" else "edges"
    if selector in updates and updates[selector] != target["params"].get(selector):
        merged.pop("topology_refs",None)
    candidate = {"id": target["id"], "type": target["type"], "params": merged}
    if isinstance(payload.get("name"), str) and payload["name"].strip():
        candidate["name"] = payload["name"].strip()
    elif "name" not in payload and target.get("name"):
        candidate["name"] = target["name"]
    index = next_model["features"].index(target)
    next_model["features"][index] = candidate
    return validate_model(next_model)


def remove_feature(model: dict[str, Any], feature_id: str) -> dict[str, Any]:
    next_model = copy.deepcopy(validate_model(model))
    remaining = [feature for feature in next_model["features"] if feature["id"] != feature_id]
    if len(remaining) == len(next_model["features"]):
        raise ValueError(f"未找到特征：{feature_id}")
    next_model["features"] = remaining
    return validate_model(next_model)


def apply_params(model: dict[str, Any], values: dict[str, Any]) -> dict[str, Any]:
    next_model = copy.deepcopy(validate_model(model))
    features_list = next_model["features"]
    if features_list and features_list[0]["type"] == "base":
        base = features_list[0]
        labels = {"length": "长度", "width": "宽度", "height": "厚度", "hole_d": "中心孔直径"}
        updates = {
            key: _num(values[key], labels[key])
            for key in labels
            if isinstance(values, dict) and values.get(key) not in (None, "")
        }
        if not updates:
            raise ValueError("没有可应用的参数")
        if not base["params"].get("code"):
            raise ValueError("该零件没有可编辑参数")
        stored = dict(base["params"].get("params") or {})
        stored.update(updates)
        from params import update_source

        base["params"]["code"] = update_source(base["params"]["code"], stored)
        base["params"]["params"] = stored
        return validate_model(next_model)
    sketch = next((f for f in next_model["features"] if f["type"] == "sketch"), None)
    pad = next((f for f in next_model["features"] if f["type"] == "pad"), None)
    hole = next((f for f in next_model["features"] if f["type"] == "hole"), None)
    if values.get("length") not in (None, ""):
        length = _num(values["length"], "长度")
        if sketch is not None:
            if sketch["params"].get("profile") == "rectangle":
                sketch["params"]["length"] = length
            else:
                sketch["params"]["diameter"] = length
    if values.get("width") not in (None, ""):
        width = _num(values["width"], "宽度")
        if sketch is not None and sketch["params"].get("profile") == "rectangle":
            sketch["params"]["width"] = width
    if values.get("height") not in (None, ""):
        height = _num(values["height"], "厚度")
        if pad is not None:
            pad["params"]["height"] = height
    if values.get("hole_d") not in (None, ""):
        hole_d = _num(values["hole_d"], "中心孔直径")
        if hole is None:
            raise ValueError("当前模型没有可修改的孔特征")
        hole["params"]["diameter"] = hole_d
    if sketch is not None and hole is not None:
        length, width = _sketch_dims(sketch)
        if length and width and float(hole["params"]["diameter"]) >= min(float(length), float(width)):
            raise ValueError("中心孔直径必须小于长度和宽度")
    return validate_model(next_model)
