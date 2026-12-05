# fern_02

plant for the jungle world. Source: Poly Haven [fern_02](https://polyhaven.com/a/fern_02), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `fern_02_lod0.glb` | LOD0: 4 variant node(s), 4600 tris in total, max 1500 per variant, 55 KB |
| `fern_02_lod1.glb` | LOD1: 4 variant node(s), 1800 tris in total, max 450 per variant, 30 KB |
| `fern_02_albedo.ktx2` | albedo+coverage, 1024x1024, 11 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), A coverage (alpha test / alpha-to-coverage at 0.5) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `fern_02` FoliageMaterial, MASK (coverage in albedo A, cutoff 0.5), double-sided, roughness 1.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0.051, flutterScale 1.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

