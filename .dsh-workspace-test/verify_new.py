import math
from pathlib import Path
from collections import defaultdict
from build123d import import_step, Vector
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder

NEW = Path(r"D:\Dev\SimpleCADforDSH\SimpleCADforDSH\models\NIST_CTC01_bracket.step")
OLD = Path(r"D:\Dev\SimpleCADforDSH\SimpleCADforDSH\models\__import_NIST_CTC01_bracket.step")


def through_holes(path, label):
    part = import_step(str(path))
    solid = part.solids()[0]
    found = []
    for f in part.faces():
        ad = BRepAdaptor_Surface(f.wrapped)
        if ad.GetType() != GeomAbs_Cylinder:
            continue
        cyl = ad.Cylinder()
        d = cyl.Axis().Direction()
        if abs(abs(d.Z()) - 1.0) > 1e-6:
            continue
        r = round(float(cyl.Radius()), 4)
        loc = cyl.Axis().Location()
        cx, cy = round(loc.X(), 3), round(loc.Y(), 3)
        area = f.area
        if abs(area - 2 * math.pi * r * 100.0) > 1.0:  # full 360 deg over 100 mm plate
            continue
        # axis must be void over the whole part height
        zs = [-98 + i * 14.5 for i in range(11)]
        if any(solid.is_inside(Vector(cx, cy, z)) for z in zs):
            continue
        found.append((cx, cy, 2 * r))
    print(f"{label}: through holes ->", sorted(found))
    bb = part.bounding_box()
    print(f"   size {round(bb.max.X-bb.min.X,3)} x {round(bb.max.Y-bb.min.Y,3)} x {round(bb.max.Z-bb.min.Z,3)}  solids {len(part.solids())}  volume {round(part.volume,2)}")
    return found


old_holes = through_holes(OLD, "ORIGINAL")
new_holes = through_holes(NEW, "MODIFIED")
print()
ok = len(old_holes) == len(new_holes) == 4
for (ox, oy, od), (nx, ny, nd) in zip(sorted(old_holes), sorted(new_holes)):
    same_pos = abs(ox - nx) < 1e-6 and abs(oy - ny) < 1e-6
    grow = round(nd - od, 4)
    ok = ok and same_pos and abs(grow - 2.0) < 1e-6
    print(f"  ({ox},{oy}) d{od} -> ({nx},{ny}) d{nd}  delta_d={grow:+} mm")
print("RESULT:", "PASS" if ok else "FAIL")
