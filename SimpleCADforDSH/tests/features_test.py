"""Feature-model runtime checks. Run with the CAD Python environment:
  python SimpleCADforDSH/tests/features_test.py
"""
import struct
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "kernel"))
import cad_cli as cad
from modeling import features as F


def plate_features(extra=()):
    return [
        {"type": "sketch", "params": {"profile": "rectangle", "length": 100, "width": 80}},
        {"type": "pad", "params": {"height": 20}},
        *extra,
    ]


def check_engine():
    model = F.build_model("plate", plate_features())
    shape = F.evaluate_model(model)
    assert [round(v, 4) for v in (shape.bounding_box().size.X, shape.bounding_box().size.Y, shape.bounding_box().size.Z)] == [100.0, 80.0, 20.0]
    assert F.summary(model) == {"length": 100.0, "width": 80.0, "height": 20.0}

    holed = F.add_feature(model, {"type": "hole", "params": {"diameter": 10, "depth": "through"}})
    shape_h = F.evaluate_model(holed)
    assert float(shape_h.volume) < float(shape.volume)
    assert F.summary(holed)["hole_d"] == 10.0

    circle = F.build_model("disk", [
        {"type": "sketch", "params": {"profile": "circle", "diameter": 80}},
        {"type": "pad", "params": {"height": 10}},
    ])
    assert round(float(F.evaluate_model(circle).volume), 0) == 50265.0

    boolean = F.add_feature(model, {"type": "boolean", "params": {"operation": "union", "shape": "box", "length": 20, "width": 20, "height": 20, "x": 60, "y": 0, "z": 0}})
    assert round(F.evaluate_model(boolean).bounding_box().size.X, 4) == 120.0

    fillet = F.add_feature(model, {"type": "fillet", "params": {"radius": 2, "edges": [0]}})
    assert len(F.evaluate_model(fillet).edges()) > 12
    chamfer = F.add_feature(model, {"type": "chamfer", "params": {"distance": 1, "edges": [0]}})
    assert float(F.evaluate_model(chamfer).volume) < float(shape.volume)

    for bad in (
        F.build_model("a", [{"type": "sketch", "params": {"profile": "rectangle", "length": 10, "width": 10}}, {"type": "pad", "params": {"height": 5}}, {"type": "chamfer", "params": {"distance": 100, "edges": [0]}}]),
        F.build_model("b", [{"type": "sketch", "params": {"profile": "rectangle", "length": 10, "width": 10}}, {"type": "pad", "params": {"height": 5}}, {"type": "fillet", "params": {"radius": 50, "edges": [0]}}]),
        F.build_model("c", [{"type": "sketch", "params": {"profile": "rectangle", "length": 10, "width": 10}}, {"type": "pad", "params": {"height": 5}}, {"type": "hole", "params": {"diameter": 10, "depth": "through", "x": 500, "y": 0}}]),
    ):
        try:
            F.evaluate_model(bad)
            raise AssertionError("invalid model should fail")
        except ValueError:
            pass
    try:
        F.validate_feature({"type": "hole", "params": {"diameter": 0}})
        raise AssertionError("zero hole should fail")
    except ValueError:
        pass
    try:
        F.validate_feature({"type": "hole", "params": {"diameter": 10, "depth": "through", "x": 1}})
        F.validate_feature({"type": "fillet", "params": {"radius": 2, "edges": []}})
        raise AssertionError("empty edges should fail")
    except ValueError:
        pass
    return holed


def check_commands(holed):
    with tempfile.TemporaryDirectory() as folder, patch.object(cad, "MODELS", Path(folder)):
        assert not cad.cmd_model("get", "missing")["hasModel"]
        assert not (cad.MODELS / "missing").exists()
        cad.cmd_model("create","multi",{"features":plate_features()})
        added = cad.cmd_model("add","multi",{"feature":body})
        assert added["ok"] and (cad.model_file(cad.MODELS, "multi.glb")).stat().st_size>1024
        revision=cad.cmd_model("get","multi")["revision"]
        try:
            cad.cmd_model("add","multi",{"revision":"stale","feature":body})
            raise AssertionError("stale revision accepted")
        except ValueError as exc:
            assert "刷新" in str(exc)
        assert cad.cmd_model("get","multi")["revision"]==revision
        multi_topo = cad.json.loads((cad.model_file(cad.MODELS, "multi.topology.json")).read_text(encoding="utf-8"))
        assert [f["body"] for f in multi_topo["faces"]].count("f3")==6
        tool_edges=[e for e in multi_topo["edges"] if e["body"]=="f3"]
        assert len(tool_edges)==12 and sorted(e["localIndex"] for e in tool_edges)==list(range(12))
        applied=cad.cmd_model("add","multi",{"feature":{"type":"fillet","params":{"target":"f3","edges":[0],"radius":1}}})
        assert applied["ok"] and applied["facts"]["solid_count"]==2
        assert applied["features"][-1]["params"]["topology_refs"]
        changed=cad.cmd_model("update","multi",{"feature_id":"f3","params":{"height":14}})
        assert changed["ok"] and changed["features"][-1]["params"]["topology_refs"]
        cad.cmd_model("undo","multi")
        cad.cmd_model("undo","multi")
        cut = cad.cmd_model("add","multi",{"feature":{"type":"boolean","params":{"operation":"subtract","tool":"f3"}}})
        assert cut["ok"] and len(list(cad.MODELS.glob("*/*.step")))==1
        assert cad.cmd_model("undo","multi")["features"][-1]["type"]=="body"
        assert cad.cmd_model("redo","multi")["features"][-1]["params"]["tool"]=="f3"
        snapshot = {p.name:p.read_bytes() for p in (cad.MODELS / "multi").glob("multi.*")}
        with patch.object(cad, "_export_glb", side_effect=RuntimeError("export error")):
            try:
                cad.cmd_model("add","multi",{"feature":body})
                raise AssertionError("failed export committed")
            except RuntimeError:
                pass
        assert snapshot == {p.name:p.read_bytes() for p in (cad.MODELS / "multi").glob("multi.*")}
        array = cad.cmd_model("add","multi",{"feature":{"type":"linear","params":{"axis":"X","pitch":120,"count":3}}})
        assert array["ok"] and array["facts"]["solid_count"]==3
        cad.cmd_model("undo","multi")
        linked=cad.cmd_model("create","linked",{"features":[{"type":"primitive","params":{"sketched":True,"shape":"box","length":20,"width":10,"height":5}}]})
        assert [f["type"] for f in linked["features"]]==["profile","primitive"]
        ref=linked["features"][0]["id"]
        rebuilt=cad.cmd_model("update","linked",{"feature_id":ref,"params":{"length":30}})
        assert abs(rebuilt["facts"]["volume_mm3"]-1500)<.001
        assert cad.cmd_model("undo","linked")["facts"]["volume_mm3"]==1000
        before_history=(cad.model_file(cad.MODELS, "linked.history.json")).read_bytes()
        assert cad.cmd_model("recompute","linked")["facts"]["volume_mm3"]==1000
        assert (cad.model_file(cad.MODELS, "linked.history.json")).read_bytes()==before_history
        try:
            cad.cmd_model("remove","linked",{"feature_id":ref})
            raise AssertionError("dependent sketch removed")
        except ValueError:
            pass
        created = cad.cmd_model("create", "plate", {"features": holed["features"], "expect_size": [100, 80, 20]})
        assert created["ok"] and created["qa"]["pass"]
        assert (cad.model_file(cad.MODELS, "plate.model.json")).is_file()
        assert (cad.model_file(cad.MODELS, "plate.step")).is_file()
        assert len((cad.model_file(cad.MODELS, "plate.glb")).read_bytes()) > 1024
        script = (cad.model_file(cad.MODELS, "plate.step.py")).read_text(encoding="utf-8")
        for key in ("length", "width", "height", "hole_d"):
            assert key in script
        topo = cad.json.loads((cad.model_file(cad.MODELS, "plate.topology.json")).read_text(encoding="utf-8"))
        assert topo["faces"] and topo["edges"] and topo["edges"][0]["points"]
        assert topo["vertices"] and len(topo["vertices"][0]["point"])==3
        assert topo["facts"]["volume_mm3"] > 0
        assert any(e.get("radius",0)>0 for e in topo["edges"])
        assert cad.cmd_model("get", "plate")["canUndo"] is False

        added = cad.cmd_model("add", "plate", {"feature": {"type": "fillet", "params": {"radius": 2, "edges": [0]}}})
        assert added["ok"] and added["canUndo"] is True and len(added["features"]) == 4
        assert cad.cmd_model("get", "plate")["canUndo"] is True

        # failed edit keeps the previous model and history untouched
        before = (cad.model_file(cad.MODELS, "plate.model.json")).read_text(encoding="utf-8")
        try:
            cad.cmd_model("add", "plate", {"feature": {"type": "chamfer", "params": {"distance": 100, "edges": [0]}}})
            raise AssertionError("oversized chamfer should fail")
        except ValueError as exc:
            assert "倒角" in str(exc)
        assert (cad.model_file(cad.MODELS, "plate.model.json")).read_text(encoding="utf-8") == before
        assert cad.cmd_model("get", "plate")["canUndo"] is True

        # invalid hole params keep the model
        try:
            cad.cmd_model("add", "plate", {"feature": {"type": "hole", "params": {"diameter": 0, "depth": "through"}}})
            raise AssertionError("zero diameter hole should fail")
        except ValueError:
            pass
        assert (cad.model_file(cad.MODELS, "plate.model.json")).read_text(encoding="utf-8") == before

        undone = cad.cmd_model("undo", "plate")
        assert undone["ok"] and len(undone["features"]) == 3 and undone["canRedo"] is True
        redone = cad.cmd_model("redo", "plate")
        assert redone["ok"] and len(redone["features"]) == 4 and redone["canUndo"] is True

        updated = cad.cmd_model("update", "plate", {"feature_id": "f1", "params": {"length": 120}})
        assert updated["ok"] and F.summary({"features": updated["features"]})["length"] == 120.0

        applied = cad.cmd_apply("plate", {"length": 100, "width": 80, "height": 20, "hole_d": 10})
        assert applied["ok"] and applied["params"]["values"]["length"] == 100.0
        assert applied["canRedo"] is False

        removed = cad.cmd_model("remove", "plate", {"feature_id": "f4"})
        assert removed["ok"] and len(removed["features"]) == 3

        # legacy script-only model: first feature edit wraps the source as a base feature
        (cad.model_file(cad.MODELS, "legacy.step.py")).write_text(
            'from build123d import *\nPARAMS = {"length": 40.0, "width": 30.0, "height": 10.0}\n\n'
            'def gen_step():\n    return Box(PARAMS["length"], PARAMS["width"], PARAMS["height"])\n',
            encoding="utf-8",
        )
        info = cad.cmd_model("get", "legacy")
        assert info["hasModel"] is False and info["editable"] is True and info["features"] == []
        legacy_added = cad.cmd_model("add", "legacy", {"feature": {"type": "hole", "params": {"diameter": 6, "depth": "through"}}})
        assert legacy_added["ok"] and [f["type"] for f in legacy_added["features"]] == ["base", "hole"]
        assert cad.cmd_model("get", "legacy")["hasModel"] is True
        legacy_undo = cad.cmd_model("undo", "legacy")
        assert legacy_undo["ok"] and [f["type"] for f in legacy_undo["features"]] == ["base"]
        legacy_apply = cad.cmd_apply("legacy", {"length": 50, "width": 30, "height": 10})
        assert legacy_apply["ok"]

        # STEP-only model: base feature imports the existing STEP, then fillet applies on top
        from build123d import Box, export_step

        export_step(Box(20, 20, 5), str(cad.MODELS / "raw.step"))
        cad.cmd_import_step("raw", cad.MODELS / "raw.step")
        export_step(Box(12,10,8),str(cad.model_file(cad.MODELS, "source.step")))
        for _ in range(2):
            cad.cmd_model("add","source",{"feature":{"type":"move","params":{"x":3}}})
        from build123d import import_step
        def center_x():
            return import_step(str(cad.model_file(cad.MODELS, "source.step"))).bounding_box().center().X
        assert abs(center_x()-6)<0.001
        cad.cmd_model("undo","source")
        assert abs(center_x()-3)<0.001
        raw_info = cad.cmd_model("get", "raw")
        assert raw_info["editable"] is True and raw_info["hasModel"] is False
        raw_fillet = cad.cmd_model("add", "raw", {"feature": {"type": "fillet", "params": {"radius": 1, "edges": [0]}}})
        assert raw_fillet["ok"] and [f["type"] for f in raw_fillet["features"]] == ["base", "fillet"]
    return True


if __name__ == "__main__":
    for kind in ("sphere", "cone", "torus"):
        model = F.build_model("demo", [
            {"type":"primitive","params":{"shape":kind,"diameter":40,"height":30,"secondary":10}},
            {"type":"move","params":{"x":10}},
            {"type":"rotate","params":{"axis":"Z","angle":90}},
            {"type":"scale","params":{"factor":2}},
            {"type":"mirror","params":{"plane":"XZ"}},
        ])
        shape = F.evaluate_model(model)
        assert abs(shape.bounding_box().center().Y + 20) < 0.01
    body = {"type":"body","params":{"shape":"box","length":10,"width":10,"height":10,"x":45,"y":-5,"z":-5}}
    multi = F.build_model("multi",plate_features([body]))
    assert len(F.evaluate_model(multi).solids()) == 2
    for op, volume in [("subtract",159500),("union",160500),("intersect",500)]:
        combined = F.add_feature(multi,{"type":"boolean","params":{"operation":op,"tool":"f3"}})
        assert abs(F.evaluate_model(combined).volume-volume)<0.01
    pair = F.add_feature(multi,body)
    pair = F.add_feature(pair,{"type":"move","params":{"target":"f4","x":5}})
    for keep in (False,True):
        result = F.add_feature(pair,{"type":"boolean","params":{"operation":"subtract","target":"f3","tool":"f4","keep":keep}})
        solids = F.evaluate_model(result).solids()
        assert sorted(round(s.volume) for s in solids) == ([500,1000,160000] if keep else [500,160000])
    renamed = F.update_feature(pair,"f3",{"name":"刀具","params":{}})
    assert renamed["features"][2]["name"] == "刀具"
    edited = F.update_feature(result,result["features"][-1]["id"],{"params":{"keep":False}})
    assert len(F.evaluate_model(edited).solids())==2
    reverse = F.add_feature(multi,{"type":"boolean","params":{"operation":"subtract","target":"f3","tool":"@main"}})
    assert abs(F.evaluate_model(reverse).volume-500)<0.01
    vertices = [[10,20],[14,20],[14,21],[11,21],[11,24],[10,24]]
    for points in (vertices,vertices[::-1]):
        prism = {"type":"primitive","params":{"shape":"polygon","vertices":points,"height":3}}
        part = F.evaluate_model(F.build_model("outline",[prism]))
        assert abs(part.volume-21)<1e-6 and abs(part.bounding_box().min.X-10)<1e-6
        assert abs(part.bounding_box().max.Z-3)<1e-6
        prism["type"]="body"
        assert len(F.evaluate_model(F.build_model("assembly",plate_features([prism]))).solids())==2
    for kind in ("linear","polar"):
        pattern={"type":kind,"params":{"count":4,"target":"f3","pitch":22,"axis":"Z" if kind=="polar" else "X","angle":360}}
        patterned=F.add_feature(multi,pattern)
        solids=F.evaluate_model(patterned).solids()
        assert len(solids)==5
        assert len({tuple(round(v,3) for v in s.bounding_box().center()) for s in solids})==5
        moved=F.add_feature(patterned,{"type":"move","params":{"target":"f4:2","z":12}})
        assert any(abs(s.bounding_box().center().Z-12)<.01 for s in F.evaluate_model(moved).solids())
    for shape,area in [("ellipse",6*3.141592653589793),("box",24),("cylinder",4*3.141592653589793),("polygon",7)]:
        params={"shape":shape,"height":5,"length":6,"width":4,"diameter":4,"vertices":vertices}
        cut=F.evaluate_model(F.build_model("cut",plate_features([{"type":"pocket","params":params}])))
        assert abs(cut.volume-(160000-area*5))<.001
    shell=F.build_model("hollow",plate_features([{"type":"shell","params":{"face":5,"thickness":2}}]))
    assert 0<F.evaluate_model(shell).volume<160000
    arc={"shape":"box","x":10,"length":10,"width":5,"sketched":True,"revolve":"Y","angle":360}
    ring=F.evaluate_model(F.build_model("ring",[{"type":"primitive","params":arc}]))
    assert abs(ring.volume-1500*3.141592653589793)<.01
    for direction, zmin in [("positive",0),("negative",-4),("centered",-2)]:
        sketch={"sketched":True,"shape":"ellipse","length":10,"width":20,"height":4,"direction":direction}
        elliptical=F.evaluate_model(F.build_model("oval",[{"type":"primitive","params":sketch}]))
        assert abs(elliptical.bounding_box().min.Z-zmin)<.001
        assert abs(elliptical.volume-200*3.141592653589793)<.001
    through={"type":"pocket","params":{"shape":"cylinder","diameter":8,"through":True}}
    bored=F.evaluate_model(F.build_model("bored",plate_features([through])))
    assert abs(bored.volume-(160000-320*3.141592653589793))<.001
    import math
    for mode,area in [("fillet",80*50-(4-math.pi)*4),("chamfer",80*50-8)]:
        sketch={"sketched":True,"shape":"box","length":80,"width":50,"height":3,"corner":{"mode":mode,"size":2}}
        rounded=F.evaluate_model(F.build_model("rounded",[{"type":"primitive","params":sketch}]))
        assert abs(rounded.volume-area*3)<.001
    model = check_engine()
    check_commands(model)
    print("features tests passed")
