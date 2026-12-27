import json
import sys
from pathlib import Path


def cmd_worker() -> int:
    """Keep one consistent kernel version for the lifetime of this process."""
    import build123d  # noqa: F401
    import cad_cli as mod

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
            if cmd == "gen":
                source = req.get("source", "")
                name = str(req.get("name", "part"))
                expect = req.get("expect_size")
                tol = float(req.get("tol", 0.2))
                if not source.strip():
                    raise ValueError("empty source")
                result = mod.cmd_write_gen(name, source, expect, tol)
            elif cmd == "retrieve":
                from retrieval.search import search
                result = search(**req["criteria"])
            elif cmd == "img2cad":
                result = mod.cmd_image_to_cad(str(req.get("name", "")),
                            str(req.get("source", "")), req.get("expect_size"),
                            req.get("ref_image"), req.get("overwrite") is True)
            elif cmd == "apply":
                name = str(req.get("name", ""))
                params = req.get("params") or {}
                if not name:
                    raise ValueError("apply needs a name")
                result = mod.cmd_apply(name, params)
            elif cmd == "import":
                name = str(req.get("name", ""))
                step = str(req.get("step", ""))
                if not name or not step:
                    raise ValueError("import needs name and step")
                result = mod.cmd_import_step(name, Path(step))
            elif cmd == "preview":
                name = str(req.get("name", ""))
                if not name:
                    raise ValueError("preview needs a name")
                result = mod.cmd_preview(name, ensure_glb=True)
            elif cmd == "similarity":
                name = str(req.get("name", ""))
                ref = str(req.get("ref_image") or "")
                if not name:
                    raise ValueError("similarity needs a name")
                result = mod.cmd_similarity(name, ref or None)
            elif cmd == "snapshot":
                name = str(req.get("name", ""))
                views = req.get("views") or []
                if not name:
                    raise ValueError("snapshot needs a name")
                result = mod.cmd_snapshot(name, views)
            elif cmd == "advice":
                name = str(req.get("name", ""))
                if not name:
                    raise ValueError("advice needs a name")
                result = mod.cmd_advice(name)
            elif cmd == "model":
                action = str(req.get("action") or "")
                name = str(req.get("name") or "")
                if not action or not name:
                    raise ValueError("model needs action and name")
                result = mod.cmd_model(action, name, req)
            else:
                raise ValueError(f"unknown worker cmd: {cmd!r}")
            if mod._should_publish_latest(str(cmd or ""), result):
                mod._publish_latest(result)
            print(json.dumps(result, ensure_ascii=False))
            sys.stdout.flush()
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
            sys.stdout.flush()
    return 0


