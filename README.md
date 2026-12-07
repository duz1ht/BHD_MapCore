# BHD MapCore

This project ports the map editor from Delta Force: Black Hawk Down, released in 2003 by NovaLogic, into a simple HTML file using Three.js. We can keep it as a web app or later migrate it to something simple like Electron, or another platform that makes it easy to reuse and build on the existing work.

## How to use
Download the repository files and extract them to any folder.
Download the rest of the files from the resources folder using this link https://drive.google.com/file/d/1oQTO6digk8jT5PJ63xNG84RsM0UKE845/view?usp=sharing, then extract them into the editor folder.

Open index.html, click File > Set Editor Folder so the editor can read the files in the folder. After that, you can open any map you want.
The resources folder already has a folder called mis_examples, so you don't have to prepare any maps. You can test those.

## Native object models
The editor loads original DFBHD 3DI models from `resources/BHD/3d_items/3di/`, and original textures from `resources/BHD/native/textures/`. The native catalog and decoder are included in the repository; the game binary assets are distributed separately, like the previous GLB assets. Use an updated local resources folder that contains these directories. The older resource archive linked above may not contain them.

The object loader prefers 3DI, with GLB fallback in `resources/BHD/3d_items/glb/` for editor-only markers or models that cannot currently be decoded. Both the main viewport and insertion preview use the same loader. The original mission file formats are unchanged.

## Rendering backends (Three.js r187)

Open the gear menu in the top toolbar to choose the rendering backend. Automatic (Recommended) currently selects WebGL 2: repeated benchmarks on an RTX 3060 Ti found it faster on all three reference maps. Explicit WebGPU is experimental and requires a secure context, a compatible browser and a native GPU adapter. Save your map before reloading to apply a preference.

If WebGPU initialization fails, the editor automatically starts WebGL 2. If the main WebGPU device is lost during editing, the editor attempts an in-place fallback to WebGL 2, retaining the mission, TIL records, imported reference model, selection and undo history. No automatic page reload is performed. If recovery itself fails, save the map before reloading. WebGL context loss is handled by the browser/Three.js restoration mechanism. The status in Editor Settings reports the actual backend and any failure.

WebGPU may have different tone mapping, transparency and performance. The WebGL 2 renderer remains the recommended production path. Existing mission formats and assets are unchanged. Browser support for file:// and the File System Access API varies; localhost/HTTPS is recommended for WebGPU.

## Keep working on it.
Feel free to continue what’s already been done.
Use AI to better understand the index.html file since it’s a simple file, to see what is and isn’t implemented.
If you have any questions, feel free to contact me on Discord at @duz1ht.

## Contributors so far
biggy, Demonic, dataspiller, Scott (NovaHQ), AngelExalted
