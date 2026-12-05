# moss_01

plant for the jungle world. Source: Poly Haven [moss_01](https://polyhaven.com/a/moss_01), CC0 1.0 Universal (public domain).

- Tiny moss tufts (17 tris each) for the ballast between sleepers; no LOD1 (cull beyond 15 m).

| File | What |
| --- | --- |
| `moss_01_lod0.glb` | LOD0: 12 variant node(s), 204 tris in total, max 24 per variant, 25 KB |
| `moss_01_albedo.ktx2` | albedo+coverage, 256x256, 9 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), A coverage (alpha test / alpha-to-coverage at 0.5) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `moss_01` FoliageMaterial, MASK (coverage in albedo A, cutoff 0.5), double-sided, roughness 1.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0, flutterScale 0.2.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

