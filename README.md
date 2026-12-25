# SimpleCADforDSH

A CAD workbench inside [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness). Describe a part in chat, inspect the solid beside the conversation, edit dimensions and download STEP or GLB files.

## Quick start

Requirements:

- Node.js 24 with npm
- A Python 3.12 environment with build123d, NumPy, SciPy and Pillow:
  `python -m pip install -r requirements.txt`

Copy the example environment file and set `SIMPLECADFORDSH_PYTHON` to that Python interpreter:

```sh
cp .env.example .env.local
```

`DSH_CLI` is optional: when unset, a built copy of `third_party/deepseek-harness` is used, otherwise the matching npm package is launched.

From the repository root, run:

```sh
npm start
```

`npm test` runs the TypeScript check and the Node test suite.

## License

See [MIT](LICENSE) LICENSE.
