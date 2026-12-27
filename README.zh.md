[English](README.md) | 简体中文

# SimpleCADforDSH

面向 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness)（dsh）的智能参数化 CAD 生成与检索插件。

在 dsh 对话中描述零件或上传参考图，Agent 会调用建模工具生成/检索可编辑的参数化模型。插件支持几何与尺寸检查、面板内改尺寸与基础建模操作，以及 STEP、STL、GLB 导出。

![SimpleCADforDSH](assets/overview.png)

## 动态

- 2026-12：新增 FreeCAD 风格特征编辑：草图、拉伸、孔、布尔、圆角、倒角、特征树与撤销重做；修复无 trimesh 时 GLB 导出坐标错误导致模型不可见的问题。
- 2026-12：按项目计划报告整理功能状态与 TODO，新增中文 README。
- 2026-12：三维视图改为仿 FreeCAD 着色；build123d 进程支持取消与耗时提示；上传增加大小限制、GLB 校验与同名覆盖保护；补充路由层测试。
- 2026-12：插件迁移到 `SimpleCADforDSH/`，提供 `npm start` 和 `npm test`，固定 Python 依赖。

## 功能

- 多模态生成：支持文本、单视角和多视角图像输入，解析零件结构与尺寸约束，生成可编辑的参数化模型。
- 资产检索：通过文本或图像检索相似 CAD 模型，展示模型来源、关键规格和版本，供用户选择加载。
- 质量检查：检查实体数量、几何有效性和关键尺寸，在工作面板中显示检查结果。
- 参数编辑：修改关键尺寸并重建模型，支持矩形轮廓、拉伸、贯穿孔、布尔并集、圆角、倒角、撤销和模型树查看。
- 导出：支持导出 STEP、STL、GLB，用于后续 CAD 编辑、三维打印和展示。

## 快速开始

需要 Node.js 24 和 npm，以及装有 `requirements.txt` 依赖的 Python 3.12 环境：

```sh
python -m pip install -r requirements.txt
cp .env.example .env.local
npm start
```

在 `.env.local` 中把 `SIMPLECADFORDSH_PYTHON` 设为上述 Python 解释器。`DSH_CLI` 可选，未设置时优先使用已构建的 `third_party/deepseek-harness`，否则启动对应版本的 npm 包。

`npm test` 运行 TypeScript 检查和 Node 测试。

## 架构

```mermaid
flowchart LR
    UI(CAD 工作台) --> HTTP[HTTP 路由] --> App(应用服务)
    Agent(DSH Agent) --> Tools[Agent 工具] --> App
    App --> Worker[Python Worker] --> OCC(Open CASCADE)
```

## TODO

- [x] 文本生成参数化模型与可编辑参数
- [x] 几何合法性与外形尺寸检查
- [x] 修改尺寸并重建模型
- [x] 矩形、圆形拉伸体与中心通孔
- [x] 本地零件库浏览与按名称筛选
- [x] STEP、STL、GLB 导出
- [ ] 单视角和多视角图像生成 CAD
- [ ] 文本生成模型适配器与统一生成器接口
- [ ] ABC 数据子集的文本、图像、多图检索及来源、规格、版本展示
- [x] 布尔并集、圆角、倒角
- [x] 撤销、操作历史与模型树
- [ ] v1.0 归档

## 文档

[项目开发启动与计划报告](SimpleCADforDSH/docs/SimpleCADforDSH课程报告-第十二组.pdf)

## 许可证

MIT，见 [LICENSE](LICENSE)。
