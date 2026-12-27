English | [简体中文](README.zh.md)

# SimpleCADforDSH

An intelligent parametric CAD generation and retrieval plugin for [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) (dsh).

Describe a part or attach a reference image in dsh chat, and an agent calls the CAD tools to build an editable parametric model. The plugin also supports retrieval and reuse of existing models, geometry and dimension checks, in-pane dimension editing with basic CAD operations, and STEP/STL/GLB export.

![SimpleCADforDSH](assets/overview.png)

## News

- 2026-12: Added FreeCAD-style feature editing: sketch, pad, hole, boolean, fillet/chamfer with edge selection, feature tree and undo/redo; fixed GLB export coordinates when trimesh is unavailable.
- 2026-12: Updated feature status and TODO from the project plan report; added the Chinese README.
- 2026-12: FreeCAD-like viewport shading; cancellable build123d worker with elapsed-time progress; upload limits, GLB validation and overwrite protection; route tests.
- 2026-12: Moved the plugin under `SimpleCADforDSH/`, added `npm start` and `npm test`, pinned Python dependencies.

## Features

- Multimodal generation: text, single-view and multi-view image inputs; extract part structure and dimensional constraints to build an editable parametric model.
- Asset retrieval: text or image queries return similar CAD models with provenance, key specifications and version details for loading and reuse.
- QA: checks solid count, geometry validity and key dimensions, and shows the results in the workbench.
- Parameter editing: edit key dimensions and rebuild, with rectangle profile, extrude, through hole, boolean union, fillet, chamfer, undo and model tree.
- Export: STEP, STL and GLB for downstream CAD editing, 3D printing and presentation.

## Quick start

Requires Node.js 24 with npm and a Python 3.12 environment with the packages in `requirements.txt`:

```sh
python -m pip install -r requirements.txt
cp .env.example .env.local
npm start
```

Set `SIMPLECADFORDSH_PYTHON` in `.env.local` to that Python interpreter. `DSH_CLI` is optional: a built `third_party/deepseek-harness` is used when present, otherwise the matching npm package is launched.

`npm test` runs the TypeScript check and Node tests.

## Architecture

```mermaid
flowchart LR
    UI(CAD Workbench) --> HTTP[HTTP Routes] --> App(Application Services)
    Agent(DSH Agent) --> Tools[Agent Tools] --> App
    App --> Worker[Python Worker] --> OCC(Open CASCADE)
```

## TODO

- [x] Text-to-CAD with editable parameters
- [x] Geometry validity and overall dimension checks
- [x] Modify dimensions and rebuild
- [x] Rectangular/circular extrusions and central through hole
- [x] Local part library browsing and name filtering
- [x] STEP, STL and GLB export
- [ ] Single-view and multi-view image-to-CAD
- [ ] Text-to-CAD model adapters and a unified generator interface
- [ ] ABC subset text, image and multi-image retrieval with provenance, specification and version details
- [x] Boolean union, fillet and chamfer
- [x] Undo, operation history and model tree
- [ ] Export compatibility checks, fixed demo script, full regression and v1.0 archive

## Docs

[Project development startup and plan report](SimpleCADforDSH/docs/SimpleCADforDSH课程报告-第十二组.pdf)

## License

MIT, see [LICENSE](LICENSE).
