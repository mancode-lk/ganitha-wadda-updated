# mountainside

rock for every world (common pack). Source: Poly Haven [mountainside](https://polyhaven.com/a/mountainside), CC0 1.0 Universal (public domain).

- L3 ridges and L4 monolith parts; scaled up a lot, hence the 1k baked normal.

| File | What |
| --- | --- |
| `mountainside_lod0.glb` | LOD0: 1 variant node(s), 3995 tris in total, max 3995 per variant, 47 KB |
| `mountainside_lod1.glb` | LOD1: 1 variant node(s), 1000 tris in total, max 1000 per variant, 19 KB |
| `mountainside_albedo.ktx2` | albedo, 1024x1024, 11 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.774 (material roughnessFactor) |
| `mountainside_normal.ktx2` | normal, 1024x1024, 11 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `mountainside` WorldMaterial, OPAQUE, roughness 0.774.

