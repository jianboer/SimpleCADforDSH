"""SimpleCADforDSH-owned CAD CLI. Does not import text-to-cad / MAC / dsh source.

Commands:
  write-gen / gen / inspect / qa / export / brief / measure / preview / params / apply
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
import traceback
from pathlib import Path
from document_transaction import document_edit
from model_paths import model_file
from urllib.parse import quote

from ir import brief_view, build_ir
from params import extract_params, load_ir, update_ir, update_source, validate_parameterized_source
from vision import best_iou, cad_silhouettes, cad_view_image, foreground_mask, grade, reference_grid
import features

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "models"


def _rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        return path.resolve().as_posix()


def _file_url(path: Path) -> str:
    resolved = path.resolve().as_posix()
    if len(resolved) > 1 and resolved[1] == ":":
        return "file:///" + quote(resolved, safe="/:")
    return "file://" + quote(resolved, safe="/")


def _models_stem(stem_or_path: str) -> str:
    text = str(stem_or_path).strip().replace("\\", "/")
    parts = Path(text).parts
    if ".." in parts or text.startswith("/") or (len(text) > 1 and text[1] == ":"):
        raise ValueError(f"scripts must live under models/: {stem_or_path!r}")
    parent = Path(text).parent.as_posix()
    name = Path(text).name
    if name.endswith(".step.py"):
        stem = name[: -len(".step.py")]
    elif name.endswith(".brief.json"):
        stem = name[: -len(".brief.json")]
    elif name.endswith(".py"):
        stem = name[: -len(".py")]
    else:
        stem = name
    if not stem or stem in {".", ".."} or any(ch in stem for ch in r'\/:*?"<>|'):
        raise ValueError(f"invalid part name: {stem_or_path!r}")
    if parent not in {".", "", "models", stem, f"models/{stem}"}:
        raise ValueError(f"scripts must live under models/: {stem_or_path!r}")
    return stem


def _models_script(stem_or_path: str) -> Path:
    stem = _models_stem(stem_or_path)
    script = (model_file(MODELS, f"{stem}.step.py")).resolve()
    try:
        script.relative_to(MODELS.resolve())
    except ValueError as exc:
        raise ValueError("scripts must live under models/") from exc
    return script


def _load_gen_step(script: Path):
    spec = importlib.util.spec_from_file_location(f"simplecadfordsh_{script.stem}", script)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {script}")
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception as exc:
        tb = "".join(traceback.format_exception(exc)).strip().splitlines()
        raise RuntimeError(
            f"user script failed: {type(exc).__name__}: {exc}\n" + "\n".join(tb[-12:])
        ) from exc
    fn = getattr(module, "gen_step", None)
    if fn is None:
        raise RuntimeError(f"{_rel(script)} must define gen_step()")
    try:
        return fn()
    except Exception as exc:
        tb = "".join(traceback.format_exception(exc)).strip().splitlines()
        raise RuntimeError(
            f"gen_step() failed: {type(exc).__name__}: {exc}\n" + "\n".join(tb[-12:])
        ) from exc


def _solid_count(shape) -> int:
    try:
        return len(shape.solids())
    except Exception:
        return 0


def _shape_facts(shape) -> dict:
    if shape is None:
        raise RuntimeError("gen_step() returned None")
    null_state = getattr(shape, "is_null", False)
    if callable(null_state):
        null_state = null_state()
    if null_state:
        raise RuntimeError("gen_step() returned an empty shape")

    valid = True
    if hasattr(shape, "is_valid"):
        valid_state = shape.is_valid
        if callable(valid_state):
            valid_state = valid_state()
        valid = bool(valid_state)

    bbox = shape.bounding_box()
    size = [
        round(float(bbox.max.X - bbox.min.X), 4),
        round(float(bbox.max.Y - bbox.min.Y), 4),
        round(float(bbox.max.Z - bbox.min.Z), 4),
    ]
    facts: dict = {
        "size_mm": size,
        "center_mm": [
            round(float((bbox.min.X + bbox.max.X) / 2), 4),
            round(float((bbox.min.Y + bbox.max.Y) / 2), 4),
            round(float((bbox.min.Z + bbox.max.Z) / 2), 4),
        ],
        "solid_count": _solid_count(shape),
        "is_valid": valid,
    }
    try:
        volume = round(float(shape.volume), 4)
    except Exception:
        volume = None
    if volume is not None:
        facts["volume_mm3"] = volume
    if hasattr(shape, "area"):
        facts["area_mm2"] = round(float(shape.area), 4)
    return facts


def _build_qa(facts: dict, expect_size: list[float] | None, tol: float, expected_bodies: int = 1) -> dict:
    checks: list[dict] = []
    if expect_size:
        if len(expect_size) != 3:
            raise ValueError("expect-size must be three numbers: X,Y,Z in mm")
        got = facts["size_mm"]
        mismatches = []
        for axis, actual, expected in zip("XYZ", got, expect_size, strict=True):
            delta = abs(actual - expected)
            if delta > tol:
                mismatches.append(
                    {
                        "axis": axis,
                        "got_mm": actual,
                        "expected_mm": expected,
                        "delta_mm": round(delta, 4),
                    }
                )
        checks.append(
            {
                "id": "overall_dimension",
                "pass": len(mismatches) == 0,
                "expected_mm": expect_size,
                "got_mm": got,
                "tolerance_mm": tol,
                "mismatches": mismatches,
            }
        )

    solid_count = int(facts.get("solid_count") or 0)
    checks.append(
        {
            "id": "single_body" if expected_bodies == 1 else "body_count",
            "expected": expected_bodies,
            "pass": solid_count == expected_bodies,
            "solid_count": solid_count,
        }
    )

    valid = bool(facts.get("is_valid", True))
    volume = facts.get("volume_mm3")
    watertight = valid and (volume is None or float(volume) > 0)
    checks.append(
        {
            "id": "watertight",
            "pass": watertight,
            "is_valid": valid,
            "volume_mm3": volume,
        }
    )

    return {
        "pass": all(item["pass"] for item in checks),
        "tolerance_mm": tol,
        "checks": checks,
    }


def _parse_size(text: str | None) -> list[float] | None:
    if not text:
        return None
    parts = [p.strip() for p in text.replace("x", ",").replace("X", ",").split(",") if p.strip()]
    if len(parts) != 3:
        raise ValueError("expect-size must look like 80,10,80")
    return [float(p) for p in parts]


def _result_for_shape(
    script: Path,
    shape,
    expect_size: list[float] | None,
    tol: float,
    *,
    export_step_file: bool,
    ref_image: str | None = None,
) -> dict:
    stem = script.name[: -len(".step.py")] if script.name.endswith(".step.py") else script.stem
    facts = _shape_facts(shape)
    result: dict = {
        "ok": True,
        "name": stem,
        "script": _rel(script),
        "facts": facts,
    }
    if export_step_file:
        from build123d import export_step

        step_path = script.with_name(f"{stem}.step")
        if export_step(shape, str(step_path)) is False:
            raise RuntimeError("STEP 导出失败")
        result["step"] = _rel(step_path)
        glb_path = script.with_name(f"{stem}.glb")
        try:
            if _export_glb(shape, glb_path):
                result["glb"] = _rel(glb_path)
        except Exception as exc:
            result["glb_error"] = str(exc)
    model = features.load_model(MODELS, stem) if features.model_path(MODELS, stem).is_file() else None
    items = model["features"] if model else []
    extra = sum(f["type"] == "body" for f in items)
    extra += sum(f["params"]["count"]-1 for f in items if f["type"] in ("linear","polar"))
    consumed = sum(f["type"] == "boolean" and "tool" in f["params"] and not f["params"].get("keep") for f in items)
    qa = _build_qa(facts, expect_size, tol, 1 + extra - consumed)
    result["qa"] = qa
    result["ok"] = qa["pass"]
    # Persist QA per part so the preview Issues section can read it without regenerate.
    try:
        (model_file(MODELS, f"{stem}.qa.json")).write_text(
            json.dumps({"name": stem, "size_mm": facts["size_mm"], **qa}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    except Exception:
        pass
    # Persist per-face topology so the viewer can pick whole faces (planar + curved).
    try:
        _write_topology_sidecar(shape, stem)
    except Exception:
        if model is not None and export_step_file:
            raise
    ir_path = model_file(MODELS, f"{stem}.ir.json")
    if ir_path.is_file():
        result["ir"] = _rel(ir_path)
    # CAD vs reference-image similarity (advisory, never fails the part on its own).
    sim = _similarity_sidecars(stem, shape, ref_image=ref_image, write_views=True)
    result["similarity"] = sim
    if sim.get("present"):
        qa["checks"].append(
            {
                "id": "similarity",
                "pass": sim.get("pass", False),
                "advisory": True,
                "score": sim.get("score"),
                "grade": sim.get("grade"),
                "best_view": sim.get("best_view"),
                "ref_image": sim.get("ref_image"),
            }
        )
    # Rule-based AI advice from QA + similarity + IR (text prompt intent).
    result["advice"] = _advice_for(stem, persist=True)
    return result


def _publish_latest(result: dict) -> None:
    name = result.get("name")
    if not name:
        return
    stem = str(name)
    artifacts: dict[str, str] = {}
    for key, suffix in (
        ("script", ".step.py"),
        ("step", ".step"),
        ("glb", ".glb"),
        ("stl", ".stl"),
        ("ir", ".ir.json"),
        ("brief", ".brief.json"),
    ):
        path = model_file(MODELS, f"{stem}{suffix}")
        if path.is_file():
            artifacts[key] = _rel(path)
    exports = result.get("exports")
    if isinstance(exports, dict):
        artifacts.update({k: str(v) for k, v in exports.items() if v})
    updated_at = int(time.time() * 1000)
    payload = {
        "name": stem,
        "updatedAt": updated_at,
        "ok": bool(result.get("ok")),
        "qa": result.get("qa"),
        "facts": result.get("facts"),
        "artifacts": artifacts,
        "view": f"/simplecadfordsh/view?name={stem}&embed=1",
    }
    MODELS.mkdir(parents=True, exist_ok=True)
    (model_file(MODELS, ".simplecadfordsh-latest.json")).write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    # Let an in-page apply finish advance its own revision immediately. Without
    # this, its next poll sees the revision it just created as an external
    # change and loads the same GLB a second time.
    result["updatedAt"] = updated_at
    result["dock"] = payload["view"]


def _should_publish_latest(command: str, result: dict) -> bool:
    """Only announce changes that can replace the model shown in the viewport.

    Metadata-only commands used to bump .simplecadfordsh-latest.json too. The embedded
    viewer treated each bump as a new mesh and repeatedly reset the camera while
    QA/snapshot/similarity/advice jobs were running.
    """
    if not result.get("name"):
        return False
    if command == "img2cad" and not result.get("ok"):
        return False
    if command in {"write-gen", "gen", "img2cad", "apply", "import", "model"}:
        return bool(result.get("facts")) if command == "model" else True
    if command == "export":
        exports = result.get("exports")
        return isinstance(exports, dict) and bool(exports.get("glb"))
    return False


def cmd_write_gen(name: str, source: str, expect_size: list[float] | None, tol: float, ref_image: str | None = None) -> dict:
    MODELS.mkdir(parents=True, exist_ok=True)
    script = _models_script(name)
    text = source.replace("\r\n", "\n")
    if "def gen_step" not in text:
        raise ValueError("source must define def gen_step()")
    # Hard gate: every generated part must be parameterized so it stays editable
    # in the in-pane editor and via simplecadfordsh_apply.
    ok, issues = validate_parameterized_source(text)
    if not ok:
        raise ValueError("源码未参数化，拒绝生成：\n- " + "\n- ".join(issues))
    script.write_text(text, encoding="utf-8")
    return cmd_gen(script, expect_size=expect_size, tol=tol, ref_image=ref_image)


def cmd_image_to_cad(name, source, expect_size=None, ref_image=None, overwrite=False):
    """One image-led generation iteration; failed geometry never replaces a part."""
    stem = _models_stem(name)
    if (model_file(MODELS, f"{stem}.model.json")).is_file():
        raise ValueError("该名称属于特征模型，请换一个零件名，避免覆盖已有特征树")
    if not overwrite and any((model_file(MODELS, f"{stem}.{ext}")).exists() for ext in ("step", "step.py", "glb")):
        raise ValueError("零件名已存在；新建请换名，修正本轮图片模型请明确 overwrite=true")
    if ref_image:
        ref_image = str(Path(ref_image).expanduser().resolve())
        if not Path(ref_image).is_file():
            raise ValueError("参考图路径不存在；对话中的图片无需传入 ref_image")

    class RejectedIteration(Exception):
        def __init__(self, result):
            self.result = result

    try:
        with document_edit(MODELS, stem):
            for view in ("iso", "front", "right", "top"):
                (model_file(MODELS, f"{stem}.view_{view}.png")).unlink(missing_ok=True)
            result = cmd_write_gen(stem, source, expect_size, 0.2, ref_image)
            if not result.get("ok"):
                raise RejectedIteration(result)
            result["images"] = [
                _rel(model_file(MODELS, f"{stem}.view_{view}.png"))
                for view in ("iso", "front", "right", "top")
                if (model_file(MODELS, f"{stem}.view_{view}.png")).is_file()
            ]
            if len(result["images"]) != 4:
                raise RuntimeError("模型预览生成失败，本轮修改已回滚")
            return result
    except RejectedIteration as rejected:
        return {"ok": False, "name": stem, "qa": rejected.result.get("qa"),
                "facts": rejected.result.get("facts"), "rolled_back": True,
                "error": "几何或尺寸检查未通过，本轮修改已回滚", "images": []}


def cmd_gen(script: Path, expect_size: list[float] | None = None, tol: float = 0.2, ref_image: str | None = None) -> dict:
    script = script.resolve()
    if not script.is_file():
        raise FileNotFoundError(_rel(script))
    return _result_for_shape(script, _load_gen_step(script), expect_size, tol, export_step_file=True, ref_image=ref_image)


def cmd_inspect(script: Path, expect_size: list[float] | None = None, tol: float = 0.2, ref_image: str | None = None) -> dict:
    script = script.resolve()
    if not script.is_file():
        raise FileNotFoundError(_rel(script))
    return _result_for_shape(script, _load_gen_step(script), expect_size, tol, export_step_file=False, ref_image=ref_image)


def cmd_qa(script: Path, expect_size: list[float] | None = None, tol: float = 0.2, ref_image: str | None = None) -> dict:
    return cmd_inspect(script, expect_size=expect_size, tol=tol, ref_image=ref_image)


def cmd_export(script: Path, formats: list[str]) -> dict:
    script = script.resolve()
    if not script.is_file():
        raise FileNotFoundError(_rel(script))
    wanted = [item.lower().lstrip(".") for item in formats]
    allowed = {"stl", "glb"}
    unknown = [item for item in wanted if item not in allowed]
    if unknown:
        raise ValueError(f"unsupported format: {unknown}; use stl or glb")
    if not wanted:
        wanted = ["stl"]

    from build123d import export_stl

    shape = _load_gen_step(script)
    stem = script.name[: -len(".step.py")] if script.name.endswith(".step.py") else script.stem
    exports: dict[str, str] = {}
    for fmt in wanted:
        if fmt == "stl":
            path = script.with_name(f"{stem}.stl")
            if not export_stl(shape, str(path)):
                raise RuntimeError(f"export_stl failed for {stem}")
            exports["stl"] = _rel(path)
        elif fmt == "glb":
            path = script.with_name(f"{stem}.glb")
            if not _export_glb(shape, path):
                raise RuntimeError(f"export_glb failed for {stem}")
            exports["glb"] = _rel(path)
    return {"ok": True, "name": stem, "script": _rel(script), "exports": exports}


def cmd_brief(name: str, payload: dict) -> dict:
    MODELS.mkdir(parents=True, exist_ok=True)
    stem = _models_stem(name)
    ir = build_ir(stem, payload)
    ir_path = model_file(MODELS, f"{stem}.ir.json")
    ir_path.write_text(json.dumps(ir, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    brief = brief_view(ir)
    brief_path = model_file(MODELS, f"{stem}.brief.json")
    brief_path.write_text(json.dumps(brief, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {
        "ok": True,
        "name": stem,
        "brief": brief,
        "ir": ir,
        "path": _rel(brief_path),
        "ir_path": _rel(ir_path),
    }


def cmd_measure(script: Path, checks: list[dict], tol: float) -> dict:
    script = script.resolve()
    if not script.is_file():
        raise FileNotFoundError(_rel(script))
    if not checks:
        raise ValueError("measure requires at least one check")
    facts = _shape_facts(_load_gen_step(script))
    size = facts["size_mm"]
    axis_index = {"X": 0, "Y": 1, "Z": 2}
    results = []
    for raw in checks:
        item = dict(raw)
        check_id = str(item.get("id") or item.get("axis") or "check")
        axis = str(item.get("axis") or "").upper()
        expected = item.get("expected_mm")
        check_tol = float(item.get("tol_mm") if item.get("tol_mm") is not None else tol)
        if axis not in axis_index:
            raise ValueError(f"measure axis must be X, Y, or Z (got {axis!r} on {check_id})")
        if expected is None:
            raise ValueError(f"check {check_id} needs expected_mm")
        got = size[axis_index[axis]]
        delta = abs(got - float(expected))
        results.append(
            {
                "id": check_id,
                "axis": axis,
                "got_mm": got,
                "expected_mm": float(expected),
                "delta_mm": round(delta, 4),
                "tolerance_mm": check_tol,
                "pass": delta <= check_tol,
            }
        )
    return {
        "ok": all(item["pass"] for item in results),
        "name": _models_stem(script.name),
        "script": _rel(script),
        "facts": facts,
        "measurements": results,
    }


def cmd_params(stem_or_path: str) -> dict:
    stem = _models_stem(stem_or_path)
    ir = load_ir(model_file(MODELS, f"{stem}.ir.json"))
    script = _models_script(stem)
    source = script.read_text(encoding="utf-8") if script.is_file() else ""
    extracted = extract_params(ir, source)
    return {"ok": True, "name": stem, **extracted}


def _document_revision(stem):
    paths = [model_file(MODELS, stem + suffix) for suffix in (".model.json", ".step.py", ".step", ".glb", ".topology.json")]
    return "|".join(f"{p.stat().st_mtime_ns}:{p.stat().st_size}" if p.is_file() else "-" for p in paths)


def _model_response(stem: str, result: dict, model: dict, history: dict) -> dict:
    script = _models_script(stem)
    source = script.read_text(encoding="utf-8") if script.is_file() else ""
    ir = load_ir(model_file(MODELS, f"{stem}.ir.json"))
    result["revision"] = _document_revision(stem)
    result["features"] = model["features"]
    result["params"] = extract_params(ir, source)
    result["canUndo"] = bool(history["past"])
    result["canRedo"] = bool(history["future"])
    return result


def _write_model_and_build(
    stem: str,
    model: dict,
    expect_size: list[float] | None = None,
) -> dict:
    """Evaluate the feature model first, then commit files; restore on failure."""
    script = _models_script(stem)
    shape = features.evaluate_model(model, models_dir=MODELS)
    source = features.render_script(model)
    MODELS.mkdir(parents=True, exist_ok=True)
    features.save_model(MODELS, stem, model)
    script.write_text(source, encoding="utf-8")
    result = _result_for_shape(script, shape, expect_size, 0.2, export_step_file=True)
    if not result.get("glb") or _glb_bad(model_file(MODELS, f"{stem}.glb")):
        raise RuntimeError(result.get("glb_error") or "预览导出失败")
    if not result["ok"]:
        raise ValueError("几何检查未通过，已恢复原模型")
    return result


def _legacy_base_model(stem: str) -> dict:
    script = _models_script(stem)
    if script.is_file():
        source = script.read_text(encoding="utf-8")
        ir = load_ir(model_file(MODELS, f"{stem}.ir.json"))
        values = extract_params(ir, source)["values"]
        return features.build_model(stem, [
            {"id": "f1", "type": "base", "params": {"code": source, "params": values}},
        ])
    step = model_file(MODELS, f"{stem}.step")
    if step.is_file():
        import shutil
        source = model_file(MODELS, f".{stem}.base.step")
        shutil.copyfile(step, source)
        return features.build_model(stem, [
            {"id": "f1", "type": "base", "params": {"step": source.name}},
        ])
    raise ValueError("该零件不支持特征编辑")


def _link_sketches(items, existing=None):
    result=[]
    used=list(existing or [])
    reserved={item.get("id") for item in items if isinstance(item,dict) and item.get("id")}
    for item in items:
        params=item.get("params") or {}
        if item.get("type") in ("primitive","body","pocket") and params.get("sketched") and not params.get("profile_ref"):
            sketch_id="sketch_"+(item.get("id") or features.next_feature_id(used))
            while sketch_id in reserved or any(f.get("id")==sketch_id for f in used):
                sketch_id += "_1"
            profile={"id":sketch_id,"type":"profile","name":"草图","params":{k:v for k,v in params.items() if k not in ("height","direction","through","revolve","angle","target")}}
            used.append(profile)
            result.append(profile)
            fid=item.get("id") or features.next_feature_id(used)
            while not item.get("id") and fid in reserved:
                fid += "_1"
            feature={**item,"id":fid,"params":{"profile_ref":sketch_id,**{k:v for k,v in params.items() if k in ("height","direction","through","revolve","angle","target")}}}
            used.append(feature);result.append(feature)
        else:
            # Keep stable IDs on existing documents and Agent feature payloads.
            used.append(item);result.append(item)
    return result


def cmd_model(action: str, name: str, payload: dict | None = None) -> dict:
    stem = _models_stem(name)
    if (payload or {}).get("revision") is not None and payload["revision"] != _document_revision(stem):
        raise ValueError("文档已被其他操作修改，请刷新模型后重新选择")
    if action == "get":
        return _model_action(action, stem, payload or {})
    with document_edit(MODELS, stem):
        return _model_action(action, stem, payload or {})


def _model_action(action, stem, payload):
    if action == "get":
        model = features.load_model(MODELS, stem)
        step=model_file(MODELS,f"{stem}.step")
        topology=model_file(MODELS,f"{stem}.topology.json")
        data=_load_sidecar(topology)
        if step.is_file() and "vertices" not in data:
            from build123d import import_step
            shape=features.evaluate_model(model,models_dir=MODELS) if model else import_step(str(step))
            _write_topology_sidecar(shape,stem)
        history = features.load_history(MODELS, stem)
        editable = (
            model is not None
            or _models_script(stem).is_file()
            or (model_file(MODELS, f"{stem}.step")).is_file()
        )
        return {
            "ok": True,
            "name": stem,
            "revision": _document_revision(stem),
            "hasModel": model is not None,
            "editable": editable,
            "features": (model or {}).get("features", []),
            "params": features.summary(model),
            "canUndo": bool(history["past"]),
            "canRedo": bool(history["future"]),
        }
    if action == "create":
        if (
            features.model_path(MODELS, stem).is_file()
            or _models_script(stem).is_file()
            or (model_file(MODELS, f"{stem}.step")).is_file()
            or (model_file(MODELS, f"{stem}.glb")).is_file()
        ):
            raise ValueError("零件名已存在，请换一个名称")
        raw = payload.get("features")
        if not isinstance(raw, list) or not raw:
            raise ValueError("创建模型需要特征列表")
        raw = _link_sketches(raw)
        model = features.build_model(stem, raw)
        expect = payload.get("expect_size")
        result = _write_model_and_build(stem, model, expect)
        history = {"past": [], "future": []}
        features.save_history(MODELS, stem, history)
        return _model_response(stem, result, model, history)
    model = features.load_model(MODELS, stem)
    if model is None:
        if action in ("add", "update", "remove"):
            model = _legacy_base_model(stem)
        elif action == "undo":
            raise ValueError("没有可撤销的操作")
        elif action == "redo":
            raise ValueError("没有可重做的操作")
        else:
            raise ValueError("该零件不支持特征编辑")
    current = features.validate_model(model)
    history = features.load_history(MODELS, stem)
    if action == "recompute":
        return _model_response(stem,_write_model_and_build(stem,current),current,history)
    if action == "undo":
        if not history["past"]:
            raise ValueError("没有可撤销的操作")
        new_model = features.validate_model(history["past"].pop())
        history["future"].append(current)
        result = _write_model_and_build(stem, new_model)
        features.save_history(MODELS, stem, history)
        return _model_response(stem, result, new_model, history)
    if action == "redo":
        if not history["future"]:
            raise ValueError("没有可重做的操作")
        new_model = features.validate_model(history["future"].pop())
        history["past"].append(current)
        result = _write_model_and_build(stem, new_model)
        features.save_history(MODELS, stem, history)
        return _model_response(stem, result, new_model, history)
    if action == "add":
        candidate = payload.get("feature")
        if isinstance(candidate,dict) and candidate.get("type") in ("fillet","chamfer","shell"):
            from topology_refs import topology_descriptor
            shape = features.evaluate_model(current,models_dir=MODELS)
            params = candidate.get("params") or {}
            owner = shape
            target = params.get("target")
            if target:
                keys = getattr(shape,"document_ids",[])
                if target not in keys:
                    raise ValueError("目标实体不存在")
                owner = shape.children[keys.index(target)]
            entities = owner.faces() if candidate["type"]=="shell" else owner.edges()
            indices = [params.get("face")] if candidate["type"]=="shell" else params.get("edges",[])
            if not indices or any(not isinstance(i,int) or isinstance(i,bool) or i<0 or i>=len(entities) for i in indices):
                raise ValueError("所选拓扑编号无效")
            candidate = {**candidate,"params":{**params,"topology_refs":[topology_descriptor(entities[i],owner) for i in indices]}}
            payload = {**payload,"feature":candidate}
    if action == "add":
        candidate=payload.get("feature")
        if isinstance(candidate,dict) and candidate.get("params",{}).get("sketched") and candidate["type"] in ("body","pocket"):
            linked=_link_sketches([candidate],current["features"])
            new_model=current
            for feature in linked:
                new_model=features.add_feature(new_model,feature)
        else:
            new_model = features.add_feature(current, candidate)
    elif action == "update":
        feature_id = str(payload.get("feature_id") or "")
        updates = payload.get("feature") if isinstance(payload.get("feature"), dict) else payload.get("params")
        new_model = features.update_feature(current, feature_id, updates)
    elif action == "remove":
        new_model = features.remove_feature(current, str(payload.get("feature_id") or ""))
    else:
        raise ValueError(f"未知模型操作：{action}")
    result = _write_model_and_build(stem, new_model)
    history["past"].append(current)
    history["past"] = history["past"][-features.HISTORY_LIMIT:]
    history["future"] = []
    features.save_history(MODELS, stem, history)
    return _model_response(stem, result, new_model, history)


def _apply_feature_params(stem: str, model: dict, values: dict) -> dict:
    with document_edit(MODELS, stem):
        return _commit_params(stem, model, values)


def _commit_params(stem, model, values):
    current = features.validate_model(model)
    updates = {
        key: values[key]
        for key in ("length", "width", "height", "hole_d")
        if isinstance(values, dict) and values.get(key) not in (None, "")
    }
    if not updates:
        raise ValueError("没有可应用的参数")
    new_model = features.apply_params(current, updates)
    merged = {k: float(v) for k, v in features.summary(new_model).items()}
    merged.update({key: float(value) for key, value in updates.items()})
    expect = [merged["length"], merged["width"], merged["height"]] if all(
        key in merged for key in ("length", "width", "height")
    ) else None
    if any(f["type"] in ("body","boolean","rotate","scale","linear","polar","pocket","shell") for f in new_model["features"]):
        expect = None
    result = _write_model_and_build(stem, new_model, expect)
    history = features.load_history(MODELS, stem)
    history["past"].append(current)
    history["past"] = history["past"][-features.HISTORY_LIMIT:]
    history["future"] = []
    features.save_history(MODELS, stem, history)
    ir_path = model_file(MODELS, f"{stem}.ir.json")
    ir = load_ir(ir_path)
    if ir and all(key in merged for key in ("length", "width", "height")):
        ir_path.write_text(
            json.dumps(update_ir(ir, stem, merged), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    return _model_response(stem, result, new_model, history)


def cmd_apply(stem_or_path: str, values: dict) -> dict:
    stem = _models_stem(stem_or_path)
    model = features.load_model(MODELS, stem)
    if model is not None:
        return _apply_feature_params(stem, model, values)
    script = _models_script(stem)
    ir_path = model_file(MODELS, f"{stem}.ir.json")
    ir = load_ir(ir_path)
    source = script.read_text(encoding="utf-8") if script.is_file() else ""
    extracted = extract_params(ir, source)
    merged = dict(extracted["values"])
    for key in ("length", "width", "height", "hole_d"):
        if key in values and values[key] is not None and values[key] != "":
            merged[key] = float(values[key])
    for key in ("length", "width", "height"):
        if float(merged.get(key) or 0) <= 0:
            raise ValueError(f"{key} must be > 0")
    hole = merged.get("hole_d")
    if hole:
        if hole <= 0:
            raise ValueError("hole_d must be > 0")
        if hole >= min(merged["length"], merged["width"]):
            raise ValueError("中心孔直径必须小于长度和宽度")
    MODELS.mkdir(parents=True, exist_ok=True)
    script.write_text(update_source(source, merged), encoding="utf-8")
    next_ir = update_ir(ir, stem, merged)
    ir_path.write_text(json.dumps(next_ir, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    expect = [merged["length"], merged["width"], merged["height"]]
    result = cmd_write_gen(stem, script.read_text(encoding="utf-8"), expect, 0.2)
    result["params"] = extract_params(next_ir, script.read_text(encoding="utf-8"))
    return result


def cmd_worker() -> int:
    """Persistent build123d worker: warm the heavy OCP import once, then serve
    one-shot gen/apply jobs over newline-delimited JSON on stdin/stdout. Makes
    successive CAD operations seconds instead of a ~14s cold import each time.
    Each job re-reads this module (importlib.reload), so editing the command
    logic needs no worker/dsh restart; build123d stays warm in sys.modules."""
    import build123d  # noqa: F401  (warm the import so later jobs reuse it)
    import importlib
    try:
        mod = importlib.import_module('cad_cli')  # this file as a reloadable module
    except Exception:
        mod = None

    def fc(name: str, *args, **kwargs):
        fn = getattr(mod, name) if mod is not None else globals()[name]
        return fn(*args, **kwargs)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": f"bad request: {exc}"}, ensure_ascii=False))
            sys.stdout.flush()
            continue
        cmd = req.get("cmd")
        if cmd == "shutdown":
            break
        try:
            if mod is not None:
                importlib.reload(mod)  # pick up edits to cad_cli.py before dispatch
                if "operations" in sys.modules:
                    importlib.reload(sys.modules["operations"])
                if "features" in sys.modules:
                    importlib.reload(sys.modules["features"])
            if cmd == "gen":
                source = req.get("source", "")
                name = str(req.get("name", "part"))
                expect = req.get("expect_size")
                tol = float(req.get("tol", 0.2))
                if not source.strip():
                    raise ValueError("empty source")
                result = fc("cmd_write_gen", name, source, expect, tol)
            elif cmd == "retrieve":
                from retrieval import search
                result = search(**req["criteria"])
            elif cmd == "img2cad":
                result = fc("cmd_image_to_cad", str(req.get("name", "")),
                            str(req.get("source", "")), req.get("expect_size"),
                            req.get("ref_image"), req.get("overwrite") is True)
            elif cmd == "apply":
                name = str(req.get("name", ""))
                params = req.get("params") or {}
                if not name:
                    raise ValueError("apply needs a name")
                result = fc("cmd_apply", name, params)
            elif cmd == "import":
                name = str(req.get("name", ""))
                step = str(req.get("step", ""))
                if not name or not step:
                    raise ValueError("import needs name and step")
                result = fc("cmd_import_step", name, Path(step))
            elif cmd == "preview":
                name = str(req.get("name", ""))
                if not name:
                    raise ValueError("preview needs a name")
                result = fc("cmd_preview", name, ensure_glb=True)
            elif cmd == "similarity":
                name = str(req.get("name", ""))
                ref = str(req.get("ref_image") or "")
                if not name:
                    raise ValueError("similarity needs a name")
                result = fc("cmd_similarity", name, ref or None)
            elif cmd == "snapshot":
                name = str(req.get("name", ""))
                views = req.get("views") or []
                if not name:
                    raise ValueError("snapshot needs a name")
                result = fc("cmd_snapshot", name, views)
            elif cmd == "advice":
                name = str(req.get("name", ""))
                if not name:
                    raise ValueError("advice needs a name")
                result = fc("cmd_advice", name)
            elif cmd == "model":
                action = str(req.get("action") or "")
                name = str(req.get("name") or "")
                if not action or not name:
                    raise ValueError("model needs action and name")
                result = fc("cmd_model", action, name, req)
            else:
                raise ValueError(f"unknown worker cmd: {cmd!r}")
            if fc("_should_publish_latest", str(cmd or ""), result):
                fc("_publish_latest", result)
            print(json.dumps(result, ensure_ascii=False))
            sys.stdout.flush()
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
            sys.stdout.flush()
    return 0


def cmd_import_step(stem: str, step_path: Path) -> dict:
    """Import a standalone STEP file and publish a GLB preview for it."""
    import shutil

    from build123d import import_step

    MODELS.mkdir(parents=True, exist_ok=True)
    shape = import_step(str(step_path))
    facts = _shape_facts(shape)
    step_out = model_file(MODELS, f"{stem}.step")
    if step_path.resolve() != step_out.resolve():
        shutil.copyfile(step_path, step_out)
    glb_out = model_file(MODELS, f"{stem}.glb")
    glb_err = None
    try:
        _step_preview(shape, stem, glb_out)
    except Exception as exc:
        glb_err = str(exc)
    result = {
        "ok": True,
        "name": stem,
        "script": _rel(step_out),
        "step": _rel(step_out),
        "facts": facts,
        "glb": _rel(glb_out) if glb_err is None else None,
        "glb_error": glb_err,
        "imported": True,
    }
    return result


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
        from step_mesh import write_step_mesh
        from uuid import uuid4

        tmp = path.with_name(f".{uuid4().hex}.tmp")
        try:
            write_step_mesh(shape, tmp)
            tmp.replace(path)
            return True
        finally:
            tmp.unlink(missing_ok=True)


def _step_preview(shape, stem, glb):
    from step_mesh import write_step_mesh
    from uuid import uuid4

    tmp = glb.with_name(f".{uuid4().hex}.tmp")
    try:
        counts = write_step_mesh(shape, tmp)
        _write_topology_sidecar(shape, stem, counts)
        tmp.replace(glb)
    finally:
        tmp.unlink(missing_ok=True)


def _write_topology_sidecar(shape, stem: str, counts=None) -> None:
    """Persist per-B-rep-face topology metadata next to the GLB. The face id
    matches the per-face mesh order in the GLB, so the viewer shows each face's
    type / real area / normal / centroid."""
    import json as _json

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
    (model_file(MODELS, f"{stem}.topology.json")).write_text(
        _json.dumps({"name": stem, "facts": _shape_facts(shape), "faces": faces, "edges": edges, "vertices":vertices, "ranges": ranges, "triangleCount": cursor}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )



def _load_sidecar(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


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


def _ref_path_for(stem: str, ref_image: str | None) -> Path | None:
    if ref_image:
        candidate = Path(ref_image)
        if candidate.is_file():
            return candidate.resolve()
        # A bare stem/path may be under models/ already.
        if not candidate.is_absolute():
            local = MODELS / candidate
            if local.is_file():
                return local.resolve()
        return None
    auto = model_file(MODELS, f"{stem}.ref.png")
    return auto if auto.is_file() else None


def _similarity_sidecars(stem: str, shape, ref_image: str | None = None, write_views: bool = True) -> dict:
    """Compute CAD-vs-reference silhouette IoU, persist <stem>.similarity.json
    and (optionally) per-view PNGs. Returns the similarity dictionary."""
    try:
        verts, tris = _shape_triangles(shape)
    except Exception as exc:
        sim = {"name": stem, "present": False, "error": f"render failed: {exc}"}
        (model_file(MODELS, f"{stem}.similarity.json")).write_text(
            json.dumps(sim, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        return sim

    views = {"front", "right", "top", "iso"}
    if write_views:
        for view in sorted(views):
            try:
                img = cad_view_image(verts, tris, view)
                img.save(model_file(MODELS, f"{stem}.view_{view}.png"))
            except Exception:
                pass

    ref_path = _ref_path_for(stem, ref_image)
    if ref_path is None:
        sim = {"name": stem, "present": False, "reason": "no reference image"}
        (model_file(MODELS, f"{stem}.similarity.json")).write_text(
            json.dumps(sim, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        return sim

    try:
        mask, source, note = foreground_mask(str(ref_path))
    except Exception as exc:
        sim = {"name": stem, "present": True, "ref_image": _rel(ref_path), "error": f"mask failed: {exc}"}
        (model_file(MODELS, f"{stem}.similarity.json")).write_text(
            json.dumps(sim, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        return sim

    ref_grid = reference_grid(mask)
    cad = cad_silhouettes(verts, tris)
    per_view = {}
    best_view, best_score, best_variant = "front", 0.0, "identity"
    for name, grid in cad.items():
        score, variant = best_iou(ref_grid, grid)
        per_view[name] = round(score, 4)
        if score > best_score:
            best_score, best_view, best_variant = score, name, variant
    label, passed = grade(best_score)
    sim = {
        "name": stem,
        "present": True,
        "ref_image": _rel(ref_path),
        "mask_source": source,
        "note": note,
        "score": round(best_score, 4),
        "grade": label,
        "pass": passed,
        "best_view": best_view,
        "best_variant": best_variant,
        "views": per_view,
        "threshold": 0.5,
    }
    (model_file(MODELS, f"{stem}.similarity.json")).write_text(
        json.dumps(sim, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return sim


def _advice_for(stem: str, *, persist: bool = True) -> dict:
    """Rule-based AI advice from QA + similarity + IR (text prompt intent)."""
    qa = _load_sidecar(model_file(MODELS, f"{stem}.qa.json"))
    sim = _load_sidecar(model_file(MODELS, f"{stem}.similarity.json"))
    ir = _load_sidecar(model_file(MODELS, f"{stem}.ir.json"))
    intent = str(ir.get("intent") or "")
    features = [
        str(item.get("text") or item.get("id") or "")
        for item in (ir.get("features") or [])
        if isinstance(item, dict)
    ]
    script = _models_script(stem)
    src = script.read_text(encoding="utf-8") if script.is_file() else ""
    extracted = extract_params(ir, src) if script.is_file() else {}
    vals = extracted.get("values") or {}

    suggestions: list[str] = []
    checks = qa.get("checks") if isinstance(qa.get("checks"), list) else []
    failed = [c for c in checks if c.get("pass") is False]
    for c in checks:
        cid = c.get("id")
        if c.get("pass") is False:
            if cid == "overall_dimension":
                for m in c.get("mismatches") or []:
                    suggestions.append(
                        f"{m.get('axis')} 轴尺寸 {m.get('got_mm')} mm 与期望 {m.get('expected_mm')} mm 相差 "
                        f"{m.get('delta_mm')} mm：调整 PARAMS 中的对应外形键。"
                    )
            elif cid == "single_body":
                suggestions.append(f"模型由 {c.get('solid_count')} 个实体组成（应为一个）：合并为单一 BuildPart 或做布尔并集。")
            elif cid == "watertight":
                suggestions.append("模型非水密/体积异常：检查是否有开面、自交或空实体。")
    if not failed:
        suggestions.append("几何校验全部通过：外形尺寸、单实体、水密均已达标。")

    if sim.get("present"):
        score = float(sim.get("score") or 0)
        view = sim.get("best_view")
        if score >= 0.80:
            suggestions.append(f"外形与参考图贴合度很高（{score:.2f}），可进入导出/打印。")
        elif score >= 0.50:
            suggestions.append(f"外形与参考图贴合度{sim.get('grade', '中等')}（{score:.2f}，最佳 {view} 视图）：建议对照 {view} 视图微调轮廓。")
        else:
            suggestions.append(f"外形与参考图贴合度偏低（{score:.2f}）：重点比对 {view} 视图的轮廓形状、孔位与倒角。")
        if str(sim.get("note", "")).startswith("fragmented"):
            suggestions.append("参考图是工程图/多视图，轮廓被碎片化，相似度仅供参考；建议改用单一视图或零件照片作为参考。")
    else:
        suggestions.append("未提供参考图，跳过相似度检测；如提供可存到 models/<名字>.ref.png 再比对。")

    if intent:
        suggestions.append(f"设计意图：{intent}。")
    if features:
        suggestions.append("需求特征：" + "；".join(features) + "。")

    hole_needed = any(("hole" in f.lower() or "孔" in f or "孔径" in f) for f in features)
    if hole_needed and not vals.get("hole_d"):
        suggestions.append("需求提到孔/孔径，但参数没有 hole_d：加一个中央通孔或补上孔径。")
    if vals.get("length") and vals.get("width") and vals.get("height"):
        suggestions.append(
            "当前可用参数：length / width / height"
            + ("" if vals.get("hole_d") else "（缺 hole_d）")
            + "；在分屏参数行可直接修改。"
        )

    advice = {
        "name": stem,
        "mode": "rule-based",
        "suggestions": suggestions,
        "summary": (
            "GEOMETRY OK" if not failed and sim.get("pass") is not False else "NEEDS WORK"
        ),
    }
    if persist:
        (model_file(MODELS, f"{stem}.advice.json")).write_text(
            json.dumps(advice, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return advice


def cmd_snapshot(stem_or_path: str, views: list[str] | None = None) -> dict:
    stem = _models_stem(stem_or_path)
    shape = _load_gen_step(_models_script(stem))
    verts, tris = _shape_triangles(shape)
    wanted = views or ["iso", "front", "right", "top"]
    images = []
    for view in wanted:
        if view not in {"iso", "front", "right", "top"}:
            raise ValueError(f"bad view: {view!r}")
        try:
            img = cad_view_image(verts, tris, view)
            path = model_file(MODELS, f"{stem}.view_{view}.png")
            img.save(path)
            images.append(_rel(path))
        except Exception as exc:
            raise RuntimeError(f"render {view} failed: {exc}") from exc
    return {"ok": True, "name": stem, "images": images}


def cmd_similarity(stem_or_path: str, ref_image: str | None = None) -> dict:
    stem = _models_stem(stem_or_path)
    shape = _load_gen_step(_models_script(stem))
    sim = _similarity_sidecars(stem, shape, ref_image=ref_image, write_views=True)
    return {"ok": True, "name": stem, "similarity": sim}


def cmd_advice(stem_or_path: str) -> dict:
    stem = _models_stem(stem_or_path)
    advice = _advice_for(stem, persist=True)
    return {"ok": True, "name": stem, "advice": advice}


def cmd_preview(stem_or_path: str, ensure_glb: bool = True) -> dict:
    stem = _models_stem(stem_or_path)
    script = _models_script(stem)
    step = model_file(MODELS, f"{stem}.step")
    glb = model_file(MODELS, f"{stem}.glb")
    # Rebuild a missing or broken GLB so the viewer always has something to show:
    # prefer the parametric script (gen), else import the bare STEP (no script).
    if ensure_glb and _glb_bad(glb):
        from build123d import import_step

        if script.is_file():
            cmd_export(script, ["glb"])
        elif step.is_file():
            _step_preview(import_step(str(step)), stem, glb)
    files = {
        "script": script if script.is_file() else None,
        "step": model_file(MODELS, f"{stem}.step"),
        "stl": model_file(MODELS, f"{stem}.stl"),
        "glb": glb,
        "ir": model_file(MODELS, f"{stem}.ir.json"),
    }
    artifacts = {
        key: _rel(path)
        for key, path in files.items()
        if path is not None and path.is_file()
    }
    if not artifacts:
        raise FileNotFoundError(f"no artifacts for {stem} under models/")
    open_path = files["step"] if files["step"].is_file() else next(
        p for p in files.values() if p is not None and p.is_file()
    )
    viewer = f"/simplecadfordsh/view?name={quote(stem)}&embed=1"
    return {
        "ok": True,
        "name": stem,
        "artifacts": artifacts,
        "open": viewer,
        "file": _file_url(open_path),
        "hint": "dsh 右侧 CAD 分屏会自动打开。独立预览页：" + viewer,
    }


def _read_json_arg(text: str, stdin: bool) -> object:
    raw = sys.stdin.read() if stdin else text
    if not str(raw).strip():
        raise ValueError("expected JSON payload")
    return json.loads(raw)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="simplecadfordsh-cad")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_write = sub.add_parser("write-gen")
    p_write.add_argument("--name", required=True)
    p_write.add_argument("--source", default="")
    p_write.add_argument("--source-stdin", action="store_true")
    p_write.add_argument("--expect-size", default="")
    p_write.add_argument("--tol", type=float, default=0.2)
    p_write.add_argument("--ref", default="")

    p_gen = sub.add_parser("gen")
    p_gen.add_argument("script")
    p_gen.add_argument("--expect-size", default="")
    p_gen.add_argument("--tol", type=float, default=0.2)
    p_gen.add_argument("--ref", default="")

    p_ins = sub.add_parser("inspect")
    p_ins.add_argument("script")
    p_ins.add_argument("--expect-size", default="")
    p_ins.add_argument("--tol", type=float, default=0.2)
    p_ins.add_argument("--ref", default="")

    p_qa = sub.add_parser("qa")
    p_qa.add_argument("script")
    p_qa.add_argument("--expect-size", default="")
    p_qa.add_argument("--tol", type=float, default=0.2)
    p_qa.add_argument("--ref", default="")

    p_exp = sub.add_parser("export")
    p_exp.add_argument("script")
    p_exp.add_argument("--format", action="append", default=[])

    p_brief = sub.add_parser("brief")
    p_brief.add_argument("--name", required=True)
    p_brief.add_argument("--json", default="")
    p_brief.add_argument("--json-stdin", action="store_true")

    p_meas = sub.add_parser("measure")
    p_meas.add_argument("script")
    p_meas.add_argument("--json", default="")
    p_meas.add_argument("--json-stdin", action="store_true")
    p_meas.add_argument("--tol", type=float, default=0.2)

    p_prev = sub.add_parser("preview")
    p_prev.add_argument("script")

    p_params = sub.add_parser("params")
    p_params.add_argument("script")

    p_apply = sub.add_parser("apply")
    p_apply.add_argument("--name", default="")
    p_apply.add_argument("script", nargs="?")
    p_apply.add_argument("--json", default="")
    p_apply.add_argument("--json-stdin", action="store_true")

    p_worker = sub.add_parser("worker")

    p_import = sub.add_parser("import")
    p_import.add_argument("--name", default="")
    p_import.add_argument("step")

    p_snap = sub.add_parser("snapshot")
    p_snap.add_argument("script")
    p_snap.add_argument("--view", action="append", default=[])

    p_sim = sub.add_parser("similarity")
    p_sim.add_argument("script")
    p_sim.add_argument("--ref", default="")

    p_adv = sub.add_parser("advice")
    p_adv.add_argument("script")

    p_model = sub.add_parser("model")
    p_model.add_argument("--action", required=True)
    p_model.add_argument("--name", required=True)
    p_model.add_argument("--json", default="")
    p_model.add_argument("--json-stdin", action="store_true")

    args = parser.parse_args(argv)
    if args.cmd == "worker":
        return cmd_worker()
    try:
        expect = _parse_size(getattr(args, "expect_size", "") or "")
        tol = float(getattr(args, "tol", 0.2))
        if args.cmd == "write-gen":
            source = sys.stdin.read() if args.source_stdin else args.source
            if not source.strip():
                raise ValueError("empty source")
            result = cmd_write_gen(args.name, source, expect, tol, args.ref or None)
        elif args.cmd == "gen":
            result = cmd_gen(_models_script(args.script), expect, tol, args.ref or None)
        elif args.cmd == "inspect":
            result = cmd_inspect(_models_script(args.script), expect, tol, args.ref or None)
        elif args.cmd == "qa":
            result = cmd_qa(_models_script(args.script), expect, tol, args.ref or None)
        elif args.cmd == "export":
            result = cmd_export(_models_script(args.script), args.format)
        elif args.cmd == "brief":
            payload = _read_json_arg(args.json, args.json_stdin)
            if not isinstance(payload, dict):
                raise ValueError("brief JSON must be an object")
            result = cmd_brief(args.name, payload)
        elif args.cmd == "measure":
            payload = _read_json_arg(args.json, args.json_stdin)
            if not isinstance(payload, list):
                raise ValueError("measure JSON must be an array of checks")
            result = cmd_measure(_models_script(args.script), payload, tol)
        elif args.cmd == "params":
            result = cmd_params(args.script)
        elif args.cmd == "apply":
            payload = _read_json_arg(args.json, args.json_stdin)
            if not isinstance(payload, dict):
                raise ValueError("apply JSON must be an object")
            name = args.name or args.script or payload.get("name")
            if not name:
                raise ValueError("apply needs a part name")
            result = cmd_apply(str(name), payload.get("params") or payload)
        elif args.cmd == "import":
            result = cmd_import_step(args.name or Path(args.step).stem, Path(args.step))
        elif args.cmd == "snapshot":
            result = cmd_snapshot(args.script, args.view)
        elif args.cmd == "similarity":
            result = cmd_similarity(args.script, args.ref or None)
        elif args.cmd == "advice":
            result = cmd_advice(args.script)
        elif args.cmd == "model":
            payload = {}
            if args.json or args.json_stdin:
                raw = _read_json_arg(args.json, args.json_stdin)
                if not isinstance(raw, dict):
                    raise ValueError("model JSON must be an object")
                payload = raw
            result = cmd_model(args.action, args.name, payload)
        else:
            result = cmd_preview(args.script)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    if _should_publish_latest(args.cmd, result):
        _publish_latest(result)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 2


if __name__ == "__main__":
    raise SystemExit(main())
