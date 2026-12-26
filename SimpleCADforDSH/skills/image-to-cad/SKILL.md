---
name: image-to-cad
description: Use when the user attaches a photo, engineering drawing, orthographic views or sketch and requests CAD reconstruction, 图片建模, 看图建模, 按图建模 or img2cad in SimpleCADforDSH. Generate editable build123d CAD, review rendered views against the image, and iteratively correct discrepancies using existing DSH vision and CAD tools. No dedicated model download.
---

# Image to editable CAD

Use the current DSH vision-capable agent and `simplecadfordsh_img2cad`. This is a generate–execute–review–revise workflow; it does not deploy IterCAD weights or claim its benchmark results. Keep all user interaction in the current DSH conversation and CAD workbench.

## Read the input

1. Inspect images attached to the conversation directly. For a local file, use DSH `read_image`. If the active model cannot inspect images, explain that an image-capable model must be selected; never pretend to have read an image or install another model automatically.
2. Identify the part's principal shape, view directions, visible holes, recesses, repeated features, and supplied dimensions. Distinguish visible evidence from hidden-geometry assumptions. Do not treat dimension lines or multi-view layout frames as part contours.
3. Use supplied dimensions in millimetres. Ask only for dimensions essential to an exact reconstruction. If the user wants an immediate approximate model, explicitly state assumed scale and hidden geometry and use `dimension_basis="estimated"`. Never present inferred pixel dimensions as measured millimetres. Engineering drawings support reconstruction better than unconstrained single photos.

## Build one iteration

Choose a new descriptive name. Author complete build123d Python with `from build123d import *`, a module-level `PARAMS` dictionary, and `def gen_step()` returning one solid. Overall dimensions use `length`, `width`, `height`; expose hole diameters, spacing, counts and other design dimensions in PARAMS as well. Use those parameters in the geometry. `Hole` takes a radius, not a diameter.

Call `simplecadfordsh_img2cad` with `name`, `source`, `dimension_basis`, and explicit `assumptions`. For known XYZ bounds, pass `expect_size` and use `specified`. For unknown scale use `estimated` and omit `expect_size`; the resulting geometry QA cannot certify real-world scale. An optional `ref_image` must be an actual accessible file path. Conversation images do not require a path, a copy, or a persistent reference cache.

Example source for a 60 × 40 × 8 mm plate with a central 10 mm through hole:

```python
from build123d import *
PARAMS = {"length": 60.0, "width": 40.0, "height": 8.0, "hole_d": 10.0}
def gen_step():
    with BuildPart() as p:
        Box(PARAMS["length"], PARAMS["width"], PARAMS["height"])
        Hole(PARAMS["hole_d"] / 2)
    return p.part
```

The tool writes editable source, STEP, GLB, QA and four rendered views to the existing parts library. It opens the model in the workbench. Failed execution or geometry/dimension checks restore the previous files. A same-name part is refused unless `overwrite=true`; feature-tree documents require a new name.

## Review and correct

1. Read `ok`, `error` and `qa`. On failure, correct the smallest source section; do not repeat inspect/qa on the same failed result. Use `overwrite=true` to revise this generated part.
2. On success, use DSH `read_image` on the absolute paths in `review_images` (start with isometric and the most relevant orthographic view). Compare them visually with the original image: silhouette, orientation, feature count, relative placement, openings and missing material. Tool execution alone is not visual acceptance. If rendering cannot be inspected, report that visual review is incomplete.
3. Correct visible discrepancies with another `simplecadfordsh_img2cad` call using the same name and `overwrite=true`. Limit automatic iterations to three total calls; stop earlier when evidence matches. If still wrong, explain the remaining mismatch and request the specific missing view or dimension rather than looping indefinitely.
4. Silhouette IoU, when a reference path is supplied, is advisory. It does not prove hole dimensions, hidden topology, or engineering-drawing accuracy. No ground-truth STEP is available from an ordinary photo, so do not report 3D IoU or Chamfer metrics as measured reconstruction accuracy.

Finish with the saved STEP/source paths, geometry QA result, whether visual review was completed, and any estimated dimensions or unresolved features. Generated CAD-as-code supports parameter editing; it does not automatically reconstruct a native feature history. For subsequent small dimensional changes use `simplecadfordsh_apply` or the existing workbench controls.
