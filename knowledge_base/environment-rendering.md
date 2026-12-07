# Native ENV rendering
Adapted from BHD_Replay/animation/native-environment.js and environment_data.py.
- Original 17x17 dome, two original PCX texture layers, height, encoded RGB cloud tint, horizon and mission fog. Both GLSL (WebGL 2) and TSL (WebGPU) paths.
- Sky follows camera XY and Z/4, and advances local cloud phase. The editor does not read live game memory, so the scroll rate is an estimate, not an exact runtime phase.
- Original msun and mglare assets render for the six day presets. fmoon1.3di, moonglow.3di and fstar.3di referenced by NIGHT1-5 are absent in both projects; no substitute assets are invented. Night cloud maps still render.
- Static terrain lighting approximates Replay's encoded diffuse term; water uses ENV surface tint. Existing object lighting and mission fog overrides remain. Full native terrain alpha/detail stages, camera-dependent solar adaptation, weather/lightning events, indoor lighting and underwater effects are not reproduced.
- Perspective colormap only; top, height and delta inspection modes preserve neutral colors. View > Sky toggles the dome; General Information > Environment previews the selected ENV without changing the saved mission.
- PCX decoder supports original 8-bit indexed and 24-bit planar RGB (including dusk3b.pcx). All 20 bundled ENV presets tested in both backends.
