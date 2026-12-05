# dry_branches_medium_01

litter for the jungle world. Source: Poly Haven [dry_branches_medium_01](https://polyhaven.com/a/dry_branches_medium_01), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `dry_branches_medium_01_lod0.glb` | LOD0: 2 variant node(s), 2000 tris in total, max 1000 per variant, 22 KB |
| `dry_branches_medium_01_lod1.glb` | LOD1: 2 variant node(s), 598 tris in total, max 300 per variant, 11 KB |
| `dry_branches_medium_01_albedo.ktx2` | albedo, 256x256, 9 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.807 (material roughnessFactor) |
| `dry_branches_medium_01_normal.ktx2` | normal, 128x128, 8 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `dry_branches_medium_01` WorldMaterial, OPAQUE, roughness 0.807.

