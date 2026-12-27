"""Read-only local part search. Image dependencies load only for visual queries."""
import json
from functools import lru_cache
import math
import re
import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from urllib.parse import quote

MODELS = Path(__file__).resolve().parents[2] / "models"




@lru_cache(maxsize=128)
def geometry(path, stamp, length, visual):
    import numpy as np
    labels = []
    if path.suffix.lower() == ".glb":
        import trimesh
        mesh = trimesh.load(str(path), force="mesh")
        size = mesh.extents
        vertices, triangles = mesh.vertices, mesh.faces
    else:
        from build123d import import_step
        shape = import_step(str(path))
        size = tuple(shape.bounding_box().size)
        kinds = {f.geom_type.name for f in shape.faces()}
        labels.extend(kinds)
        for kind, label in {"CYLINDER":"圆柱面", "CONE":"圆锥面", "PLANE":"平面",
                            "TORUS":"环面", "SPHERE":"球面"}.items():
            if kind in kinds:
                labels.append(label)
        if visual:
            vertices, triangles = shape.tessellate(0.05, 0.25)
            vertices = np.array([tuple(v) for v in vertices])
    views = {}
    if visual:
        from geometry.vision import cad_view_image, reference_grid
        for view in ("front", "right", "top", "iso"):
            image = cad_view_image(vertices, triangles, view, size=256)
            views[view] = reference_grid(np.asarray(image) < 128)
    return [round(float(v), 4) for v in size], labels, views


ALIASES = {"bearing":"轴承", "linear_bearing":"直线轴承", "bracket":"支架",
           "mounting":"安装件", "pulley":"带轮", "sprocket":"链轮",
           "profile":"型材", "fastener":"紧固件", "bolt":"螺栓", "gear":"齿轮"}


def compact(text):
    return re.sub(r"[\W_]+", "", text.casefold().replace("×", "x"))


def keywords(query):
    return list(dict.fromkeys(filter(None, map(compact, re.findall(
        r"[a-zA-Z0-9×._-]+|[\u3400-\u9fff]+", query)))))


def text_match(terms, name, labels):
    fields = [name, *labels, *(v for k,v in ALIASES.items() if k in name.lower())]
    words = [compact(s) for s in fields if s]
    hits = []
    for term in terms:
        if any(term in word for word in words):
            hits.append(term)
        else:
            matches = [w for w in words if len(w) >= 2 and w in term]
            if matches:
                hits.append(max(matches, key=len))
    return sum(len(h) for h in hits) / sum(map(len, terms)), hits


def silhouette(path):
    import numpy as np
    from PIL import Image, ImageOps
    from geometry.vision import _otsu, reference_grid

    with Image.open(path) as image:
        if image.width * image.height > 32000000:
            raise ValueError("图片过大，请裁剪零件区域")
        image = ImageOps.exif_transpose(image)
        image.thumbnail((1024, 1024))
        alpha = np.asarray(image.convert("RGBA"))[:, :, 3]
        if alpha.min() < 250:
            mask = alpha > 0
            note = "alpha"
        else:
            gray = np.asarray(image.convert("L"), dtype=float) / 255
            threshold = _otsu(gray)
            if threshold is None:
                raise ValueError("图片没有可识别的前景")
            mask = gray < threshold
            note = "grayscale"
        # A tightly cropped part can occupy more than half the frame.
        if np.mean(np.concatenate((mask[0], mask[-1], mask[:, 0], mask[:, -1]))) > .7:
            mask = ~mask
        grid = reference_grid(mask)
        if grid is None or not grid.any() or mask.all():
            raise ValueError("图片没有可识别的前景")
        return grid, note


def visual_match(refs, views):
    import numpy as np
    from geometry.vision import iou

    best = [(0., "") for _ in refs]
    for path, grid in views.items():
        if grid is None:
            continue
        variants = [np.rot90(g, k) for g in (grid, grid[:, ::-1]) for k in range(4)]
        for i, ref in enumerate(refs):
            score = max(iou(ref, g) for g in variants)
            if score > best[i][0]:
                best[i] = (score, str(path))
    return best


def search(query="", images=None, size_mm=None, limit=5):
    terms = keywords(query)
    if not (terms or images or size_mm):
        raise ValueError("请提供关键词、图片或外形尺寸")
    if not 1 <= limit <= 10 or len(images or []) > 4:
        raise ValueError("最多 4 张图片、10 个结果")
    if size_mm is not None and (len(size_mm) != 3 or not all(math.isfinite(x) and x > 0 for x in size_mm)):
        raise ValueError("请输入三个正数作为外形尺寸")
    refs, notes, results = [], [], []
    for image in images or []:
        path = Path(image)
        if not path.is_absolute() or not path.is_file():
            raise ValueError("图片需要可访问的本地绝对路径")
        grid, note = silhouette(path)
        refs.append(grid)
        notes.append(note)
    skipped = []
    for folder in sorted(MODELS.iterdir()):
        name = folder.name
        if not folder.is_dir() or folder.is_symlink() or name.startswith("."):
            continue
        files = {p.suffix.lower():p for p in folder.iterdir()
                 if p.stem == name and p.is_file() and not p.is_symlink()}
        model = files.get(".step") or files.get(".stp") or files.get(".glb")
        if not model:
            continue
        try:
            stat = model.stat()
            size, labels, views = geometry(model, stat.st_mtime_ns, stat.st_size, bool(refs))
        except Exception:
            skipped.append(name)
            continue
        row = dict(name=name, title=name, surfaces=labels, model=str(model),
                   size_mm=size, open="/simplecadfordsh/view?name=" + quote(name))
        scores = []
        if terms:
            score, row["matched"] = text_match(terms, name, labels)
            if not score and not refs:
                continue
            scores.append((score, 2))
        if size_mm:
            if not size or len(size) != 3 or min(size) <= 0:
                continue
            ratios = [min(a,b)/max(a,b) for a,b in zip(sorted(size), sorted(size_mm))]
            scores.append((math.prod(ratios), 3))
        if refs:
            matches = visual_match(refs, views)
            if not any(path for _, path in matches):
                skipped.append(name)
                continue
            row["views"] = [dict(iou=round(s, 4), view=p) for s,p in matches]
            scores.append((sum(s for s,_ in matches)/len(refs), 5))
        row["score"] = round(sum(s*w for s,w in scores)/sum(w for _,w in scores), 5)
        results.append(row)
    results.sort(key=lambda row: -row["score"])
    return dict(ok=True, matches=results[:limit], total=len(results), image_notes=notes, skipped=skipped)


if __name__ == "__main__":
    try:
        print(json.dumps(search(**json.load(sys.stdin))))
    except (ValueError, TypeError, OSError) as exc:
        print(json.dumps(dict(ok=False, error=str(exc))))
