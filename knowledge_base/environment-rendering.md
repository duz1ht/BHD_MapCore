# Native ENV rendering
Adapted from BHD_Replay/animation/native-environment.js and environment_data.py.
- Original 17x17 dome, two original PCX texture layers, height, encoded RGB cloud tint, horizon and mission fog. Both GLSL (WebGL 2) and TSL (WebGPU) paths.
- Sky follows camera XY and Z/4, and advances local cloud phase. The editor does not read live game memory, so the scroll rate is an estimate, not an exact runtime phase.
- Original msun and mglare assets render for the six day presets. fmoon1.3di, moonglow.3di and fstar.3di referenced by NIGHT1-5 are absent in both projects; no substitute assets are invented. Night cloud maps still render.
- Terrain uses the original diffuse term, ENV tint, detail texture and colormap alpha. Water uses the ENV surface tint.
- Native 3DI objects use outdoor ambient and directional light per vertex. Retail FUN_00518770 fixes the vertex color at white. The ENV parser leaves `vertex_rgb` out of the lighting calculation.
- Object exposure uses the terrain shadow grid reconstructed from CPT data. Interior attachments come from CDTA volumes of type 8, using the 0.5 m sphere test in FUN_00475460 and FUN_00474f00. In a LAN session on `tdmr_01a.bms`, all 16 linked decorations matched the original building and collision part.
- Lamps use authored 3DI positions and ranges. Attached objects use unowned lamps and eligible lamps from their building part. LIGHTSWITCH0–3 use the original enabled defaults. Other animated lights use authored RGB where available. Looking toward the visible sun adjusts the scene brightness and adds glare.
- Weather, mission-script light changes, the game's Direct3D gamma ramp, underwater effects and pixel parity with a live game capture remain outside this approximation.
- Perspective colormap only; top, height and delta inspection modes preserve neutral colors. View > Sky toggles the dome; General Information > Environment previews the selected ENV without changing the saved mission.
- PCX decoder supports original 8-bit indexed and 24-bit planar RGB (including dusk3b.pcx). All 20 bundled ENV presets tested in both backends.
