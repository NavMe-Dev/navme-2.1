# Campus model builder

This guide describes the platform builder. The dashboard architecture builds
introduced in `3d2d298` run from `dashboard/` and are documented in the
[UNC Charlotte 3D viewer guide](../../../dashboard/scripts/architecture.md).

The separate viewer opens at `/campus-model/index.html` on the dashboard server. Its generated files live under `dashboard/public/campus-model/model.local/`. The directory includes the scan poses, connected walk positions, per-tile geometry, campus overview and photographs that the viewer needs.

From the repository root, build a campus into a fresh output directory with Python, NumPy, Pillow, SciPy and a C++17 compiler.

```sh
python3 platform/tools/campus_model/build_model.py /path/to/uncc-main-campus/assets dashboard/public/campus-model/model.local
```

The input directory contains `meta.json`, the six WebP faces under `tiles/<scan>/1/`, and the mesh manifest, geometry and baked textures under `surface-v1/`. On macOS with standalone Command Line Tools, the build can use `DEVELOPER_DIR=/Library/Developer/CommandLineTools`.

The builder checks visibility from nearby capture positions to triangle centers across the full campus mesh. It records a fixed capture for each supported triangle. The viewer calculates photograph coordinates from the surface position in the original model. Unsupported triangles use vertex colors sampled from the exported surface texture.

The overview uses a reduced mesh. Zoom near a building or enter a scan to load the corresponding full-detail tiles. Photograph loading is bounded by proximity. Buildings and interiors are limited to the surfaces present in the input scan.

The wayfinding dollhouse uses the same colored overview triangles and camera framing. Rebuild its portable, progressively loaded packages after changing the campus model.

```sh
python3 platform/tools/campus_model/pack_overview.py dashboard/public/campus-model/model.local dashboard/public/campus-model/overview
```
