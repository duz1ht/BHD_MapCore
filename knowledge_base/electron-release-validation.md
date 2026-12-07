# BHD MapCore 0.1.0 — Electron migration validation

## Scope

Windows x64 local release candidate. The twelve migration stages are implemented. Public redistribution is not authorized or performed by this validation. The game assets' redistribution rights, Authenticode signing, clean Windows VM testing and cross-vendor GPU checks remain release gates.

## Regression

Run `npm run test:regression` (includes platform, security, resources, missions, companions, lifecycle, desktop UX, single instance, offline rendering, WebGL 2/WebGPU and startup fallback, plus all-example roundtrip). The full pre-roundtrip suite passed; the newly added roundtrip and expanded companion test also passed separately. The latter verifies a zero-record TIL can be saved after deleting all tiles (16-byte valid header); only nonempty mission MapTile references require nonempty TIL records. Original sample files were not modified. `npm run test:roundtrip` parses and rebuilds all ten MIS examples, compiles BMS, compares non-tile entity counts, checks byte-exact recompilation of unchanged BMS through its preserved source and compares TIL record content/header. It is not a full game-engine semantic equivalence proof.

| Map | MIS items | BMS entities | Events | TIL records |
|---|---:|---:|---:|---:|
| ADK_02a | 785 | 785 | 11 | 673 |
| CTFM_01b | 820 | 820 | 27 | 994 |
| DMM_01g | 565 | 565 | 9 | 349 |
| FBM_03a | 637 | 637 | 4 | 281 |
| KHM_01g | 465 | 465 | 9 | 349 |
| SDM_01K | 652 | 652 | 9 | 161 |
| SPBHD_03 | 2161 | 2161 | 158 | 907 |
| TDMr_05a | 1168 | 1168 | 7 | 126 |
| TKHM_01h | 568 | 568 | 9 | 349 |
| White Hell TDM | 2941 | 1078 | 6 | 1863 |

White Hell's extra 1863 map-tile items are represented in the companion TIL, not BMS entity rows.

## Desktop/browser benchmark

Ryzen 7 7800X3D, RTX 3060 Ti 8 GiB, ~32 GiB RAM; Chrome 158.0.8127.108 vs development Electron 45.6.1 / Chromium 156.0.8078.129. Three.js r187 in both. Fresh temporary profiles per runtime/backend, local HTTP on loopback for Chrome and app:// protocol for Electron, same resource allowlist and 1440x900 CSS viewport (1020x771 rendering canvas). Each map: 15 warm-up frames then 60 measured frames; manual renderFrame and GPU completion synchronization, not presentation/monitor FPS. Map loading excludes initial mission file read and includes warm-up. Each runtime/backend uses one process tree for all three maps, in the same order (caches accumulate). Draw calls, triangle count, camera, terrain sectors and model counts matched in the final run. Initial unaligned run was discarded. RAM metric is sum of process private committed memory, not exclusive physical RAM; working-set sums are also in raw JSON but double count shared pages. GPU memory is the NVIDIA system-wide reading minus that runtime's idle baseline; not exclusive per-process VRAM. One run, no statistical confidence interval. The benchmark is not a user-visible FPS measurement.

| Map | Chrome GL2 ms | Electron GL2 ms | Chrome GPU ms | Electron GPU ms |
|---|---:|---:|---:|---:|
| SDM_01K | 4.217 | 3.193 | 5.538 | 5.800 |
| FBM_03a | 2.472 | 2.432 | 4.802 | 4.993 |
| White Hell TDM | 6.738 | 7.022 | 11.623 | 10.212 |

WebGL 2 remains faster than WebGPU for all three tested maps in Electron. Automatic continues to select WebGL 2. Chrome/Electron differences vary by map and backend; no universal speedup claim. The missing speaker.glb in Stadium Feud A is an existing asset omission in both environments, not caused by migration. No substitute model was invented.

Raw data: `knowledge_base/electron-benchmark.json`. Reproduce using `npm run benchmark:desktop` (Chrome installed, local asset pack and GPU required).

## Remaining limitations

- Native Windows dialogs, taskbar/Explorer appearance and physical printing still need manual verification.
- GPU cache/teardown warnings observed during short tests; full-scene recovery passes.
- No in-game testing of compiled BMS, pixel-level visual equivalence, repeated performance runs, multi-vendor driver checks or clean-machine deployment test.
- Local assets and code must be trusted; no formal security audit or crash recovery. No file associations/registry edits.
- No digital signature or public upload. Check the rights to redistribute game assets.
