# flower_gazania

plant for the city world. Source: Poly Haven [flower_gazania](https://polyhaven.com/a/flower_gazania), CC0 1.0 Universal (public domain).

- Flowering variants d, e, f (a-c are leaf rosettes without flowers).

| File | What |
| --- | --- |
| `flower_gazania_lod0.glb` | LOD0: 3 variant node(s), 1790 tris in total, max 600 per variant, 36 KB |
| `flower_gazania_lod1.glb` | LOD1: 3 variant node(s), 590 tris in total, max 200 per variant, 18 KB |
| `flower_gazania_albedo.ktx2` | albedo+coverage, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), A coverage (alpha test / alpha-to-coverage at 0.5) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `flower_gazania` FoliageMaterial, MASK (coverage in albedo A, cutoff 0.5), double-sided, roughness 1.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0.03, flutterScale 1.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

