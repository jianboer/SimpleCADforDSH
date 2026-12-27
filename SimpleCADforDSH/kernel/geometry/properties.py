"""B-rep measurements and dimensional checks."""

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


