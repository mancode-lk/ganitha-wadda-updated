# island_tree_02

tree for the jungle world. Source: Poly Haven [island_tree_02](https://polyhaven.com/a/island_tree_02), CC0 1.0 Universal (public domain).

- Reseeded through its own geometry nodes (tree_gn.py): 3 variants, LOD0 leaf-cluster cards, LOD1 clump cards.
- tree_gn seeds: island_tree_02_v1 branch 11 leaf 7; island_tree_02_v2 branch 23 leaf 19; island_tree_02_v3 branch 37 leaf 29

| File | What |
| --- | --- |
| `island_tree_02_lod0.glb` | LOD0: 3 variant node(s), 13294 tris in total, max 4527 per variant, 274 KB |
| `island_tree_02_lod1.glb` | LOD1: 3 variant node(s), 5070 tris in total, max 1878 per variant, 116 KB |
| `island_tree_02_bark_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.76 (material roughnessFactor) |
| `island_tree_02_bark_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `island_tree_02_leaves_albedo.ktx2` | albedo+coverage, 1024x1024, 11 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), A coverage (alpha test / alpha-to-coverage at 0.5) |
| `island_tree_02_leaves_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `bark` FoliageMaterial, OPAQUE, roughness 0.76; `leaves` FoliageMaterial, MASK (coverage in albedo A, cutoff 0.5), double-sided, roughness 0.8.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0.433, flutterScale 1.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

**Impostor.** Row 0 of `../impostors/impostors.json` (16 yaw frames, see that folder's README).

