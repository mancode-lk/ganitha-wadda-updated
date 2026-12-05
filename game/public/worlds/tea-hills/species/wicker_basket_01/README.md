# wicker_basket_01

prop for the tea-hills world. Source: Poly Haven [wicker_basket_01](https://polyhaven.com/a/wicker_basket_01), CC0 1.0 Universal (public domain).

- Woven strands cannot survive decimation: voxel-remeshed shell (4 mm) with albedo x AO baked from the strands (no normal map, roughness 0.88).

| File | What |
| --- | --- |
| `wicker_basket_01_lod0.glb` | LOD0: 1 variant node(s), 1199 tris in total, max 1199 per variant, 25 KB |
| `wicker_basket_01_lod1.glb` | LOD1: 1 variant node(s), 582 tris in total, max 582 per variant, 14 KB |
| `wicker_basket_01_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.88 (material roughnessFactor) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `wicker_basket_01` WorldMaterial, OPAQUE, roughness 0.88.

