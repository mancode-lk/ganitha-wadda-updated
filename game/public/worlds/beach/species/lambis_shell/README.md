# lambis_shell

prop for the beach world. Source: Poly Haven [lambis_shell](https://polyhaven.com/a/lambis_shell), CC0 1.0 Universal (public domain).

- Shell scatter (about 0.2 m): LOD0 only, cull beyond about 15 m (a 100-triangle LOD1 breaks the spiral into shards).

| File | What |
| --- | --- |
| `lambis_shell_lod0.glb` | LOD0: 1 variant node(s), 300 tris in total, max 300 per variant, 7 KB |
| `lambis_shell_albedo.ktx2` | albedo, 256x256, 9 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.405 (material roughnessFactor) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `lambis_shell` WorldMaterial, OPAQUE, roughness 0.405.

