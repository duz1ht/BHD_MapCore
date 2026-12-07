# BHD MapCore

This project ports the map editor from Delta Force: Black Hawk Down, released in 2003 by NovaLogic, into an HTML/JavaScript editor using Three.js, available in a browser or as an Electron desktop application under development.

## How to use
Download the repository files and extract them to any folder.
Download the rest of the files from the resources folder using this link https://drive.google.com/file/d/1oQTO6digk8jT5PJ63xNG84RsM0UKE845/view?usp=sharing, then extract them into the editor folder.

For browser use, open index.html and click File > Set Editor Folder so the editor can read the files in the folder. For Electron development, follow the instructions below; the resource folder is detected automatically.
The resources folder already has a folder called map_examples, so you don't have to prepare any maps. You can test those.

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

## Electron desktop (development)

The desktop bootstrap uses Electron 45.6.1. Install Node.js and npm on the development machine, then run from the repository root:

```sh
npm ci
npm start
```

The editor opens in its own BHD MapCore window and retains its existing HTML menu. Electron automatically loads resources from `resources/BHD` beside the development project, independently of the working directory. Set Editor Folder is not displayed in Electron. Three.js and its renderer dependencies load locally. Windows distribution is planned for a later stage.

Run `npm run test:electron` for the startup smoke test. It checks the editor title, menu, viewport, preload runtime marker and renderer security settings. This is not a full map or GPU regression test.

## Local graphics dependencies (offline)

Three.js r187, GLTFLoader, WebGPU and TSL are bundled in `resources/BHD/vendor/three-r187.js`. The bundle and Three.js MIT license are distributed with the editor, so opening index.html does not require npm or a CDN. Game assets are still supplied separately.

The pinned npm dependencies and esbuild script reproduce the bundle: run `npm ci` and `npm run build:vendor` from the repository root. Commit the generated bundle together with any dependency changes. The classic-script bundle supports file:// without weakening Electron security or requiring an HTTP server. WebGPU module initialization remains on demand.

Run `npm run test:offline` to block HTTP/HTTPS requests in the Electron renderer and verify Three.js revision, shared module identity, GLTF parsing and a simple draw with both WebGL 2 and native WebGPU. The test requires a WebGPU-capable GPU; it is not a full mission regression test.

## Platform abstraction

`platform/filesystem.js` is the renderer-side boundary for resource reads, directory traversal, file dialogs, writes, downloads and runtime detection. Editor code calls `BHDPlatform` instead of the browser File System Access API directly. Its file and directory handles are opaque references with `name` and `kind` metadata; reads return standard File objects and writes accept text or binary data. The resource strategy is exposed through `usesFolderResources`, independently of the `runtime` identifier (`electron`, `browser-file` or `browser-web`).

Electron now serves editor files and read-only assets through the secure `app://mapcore/` protocol. Directory listing uses a narrowly scoped IPC call restricted to the game resource root. The main process validates paths, resolves symlinks, rejects access outside the permitted roots, and streams local files without a server. Development resources are located under `app.getAppPath()/resources/BHD`; packaged resources are planned under `process.resourcesPath/BHD`. Browser execution retains its previous folder picker or HTTP strategy. Mission and companion file operations use native Electron dialogs and scoped IPC.

Run `npm run test:platform` for adapter contract tests, `npm run test:electron` for runtime integration and `npm run test:offline` for the offline rendering smoke test. Platform unit tests use mocked handles and pickers; they do not replace manual mission open/save regression tests.

Run `npm run test:resources` with the game asset pack installed to exercise automatic startup, resource reads, directory listings, blocked paths and the bundled SDM_01K.bms mission with terrain/TIL while HTTP(S) is blocked. No original map files are modified. The Electron origin changed from file:// to app://mapcore; previous localStorage preferences may not carry over until the persistence stage.

## Native mission file operations

In Electron, File > Open, Save and Save As use native Windows dialogs for MIS and BMS. Save reuses the previously selected destination; Save As and format conversion prompt for a new destination. File paths remain in the main process and the renderer receives only per-window opaque handles. Mission writes use a temporary file in the destination directory and rename it into place, so failed writes do not directly truncate the existing mission. Mission parsers, compilation and browser fallback remain unchanged.

In Electron, TIL and reference sidecars are now associated with the chosen mission destination. See the companion file section below. Browser operation is unchanged.

Run `npm run test:missions` with the game assets installed to exercise New, MIS/BMS save and reopen, overwrite, conversion, cancellation and a real mission copy through the native IPC and on-disk I/O. The test substitutes dialog results with temporary paths, so actual interactive dialog appearance must still be checked manually. It does not overwrite the bundled example missions.

## Native companion files and reference assets

When opening an MIS/BMS from disk, Electron first looks for the same-stem TIL in the mission directory. A missing required TIL can be selected using the native dialog. Desktop opening does not silently substitute a bundled TIL from a different directory. Save and Save As write the mission, TIL (if present or edited), and reference transform sidecar (if present) using the selected destination stem. The existing .txt sidecar format is retained. Removing a reference explicitly removes its recognized sidecar on the next save; unrelated .txt files are never overwritten or deleted.

Reference GLB import uses a native file dialog. Relative external buffers and supported textures within the GLB directory are resolved locally; remote and escaping paths are rejected. A reference stored alongside the map can be restored automatically, with its saved transform. References outside the mission directory are not copied or opened by arbitrary paths from sidecar metadata: the editor asks the user to re-import the model. The GLB itself and its dependencies are not modified or embedded in MIS/BMS/TIL.

Project saving stages all files and backs up existing targets before replacement. If a replacement fails, already-replaced files are restored where possible. This is not a cross-file atomic transaction in the event of a power loss or process termination; a failed rollback retains recovery backups.

Run `npm run test:companions` with the game asset pack installed to verify real TIL loading, saving in another directory, native reference import with an external buffer, automatic and manual restoration, sidecar deletion and preservation of original files. `npm run test:platform` includes rollback and path validation tests. Native dialog results are simulated in the smoke tests; interactive dialog appearance remains a manual check.

## Electron graphics compatibility

Electron 45.6.1 / Chromium 156 and the bundled Three.js r187 retain the existing WebGL 2 and native experimental WebGPU backends. Automatic (Recommended) still selects WebGL 2. No graphics API, renderer or material migration is required for desktop operation on the tested NVIDIA Ampere adapter.

Run `npm run test:graphics` with the game asset pack installed. The suite runs in a disposable Electron session, blocks HTTP(S), and exercises both FBM_03a.bms (dvt1, 637 mission items, 281 TIL records) and SDM_01K.bms (dvd1, 652 items, 161 TIL records). It submits real GPU draws for terrain, water, TIL overlays, native 3DI materials, instancing, fog, selection/gizmos, perspective/top view, wireframe/xray/category colors/default, item preview and terrain preview. It checks WebGL context loss/restoration, native WebGPU device destruction and in-place fallback preserving mission, TIL, selection, undo and reference model, and item preview recreation. A separate startup test simulates an unavailable WebGPU API. Tests do not change saved user preferences or original map files.

These are rendering-path and state regression tests, not visual pixel parity or FPS benchmarks. The earlier small offline smoke test can still report Chromium GPU command-buffer warnings at process teardown despite passing draws; the full-scene tests did not reproduce those warnings. Cross-vendor driver validation and manual visual comparisons remain outstanding.

## Desktop settings and application lifecycle

Electron stores preferences using Chromium localStorage under the stable `app://mapcore` origin and the `BHD MapCore` user-data profile (on Windows, `%APPDATA%/BHD MapCore`). Window position, normal size and maximized state are stored separately in `window-state.json`. Invalid or off-screen bounds are corrected against connected displays. A minimized window is not persisted as minimized. Preferences previously stored under `file://` are not automatically imported: that origin is separate, and the attempted migration was not reliable. Re-select those preferences once if needed; current `app://mapcore` preferences are retained.

New, Open and desktop Close check the last successfully loaded/saved mission snapshot, including mission text, TIL content and reference model transformations. Save, Don't Save and Cancel reuse the editor confirmation dialog. Closing is blocked if a save fails or a mission file operation is in progress. Open editing dialogs must be applied or closed before saving. This is not crash recovery or automatic backup of unsaved changes.

Run `npm run test:lifecycle` for two independent Electron launches in a temporary profile, verifying preference restoration, real window closure/cancellation, saved window bounds and dirty-state detection. Save success/failure in the lifecycle confirmation test is simulated; real native mission and companion writes are covered by the existing smoke tests. `npm run test:platform` covers window-state validation, including a disconnected display and malformed JSON. Automated smoke tests use isolated sessions to avoid altering user preferences.

## Desktop UX and Windows integration

The official BHD MapCore logo is stored in `resources/BHD/editor_icons/mapcore-logo.png`, used in the editor toolbar and browser favicon. The desktop window and executable use `electron/mapcore.ico`, a multi-resolution Windows icon generated from the same logo by `scripts/build-icon.ps1`. The current mission filename (or Untitled) appears in the window title. The existing HTML menu remains the editor's interface; File > Exit closes the window using the existing unsaved-change protection.

Desktop shortcuts: Ctrl+N (new), Ctrl+O (open), Ctrl+S (save), Ctrl+Shift+S (save as), Ctrl+W (close). Drop one MIS or BMS file from Explorer onto the editor, or pass its path on the command line, for example `npm start -- "C:/Maps/My Map.mis"`. The native mission service resolves the selected path and loads sibling companions normally. A second launch forwards its mission to the existing window rather than opening another editor. Unsaved-change confirmation still applies. File paths from drag-and-drop are obtained by the isolated preload using Electron webUtils; synthetic page events cannot grant filesystem paths. Unsupported or multiple dropped files are rejected.

Windows executable icon embedding, file associations and distribution are deferred to packaging; no system registry changes are made in this stage. Run `npm run test:desktop` for icon decoding, trusted Chromium drag/drop, mission and TIL loading, cancel/discard, title and shortcut handling. Run `npm run test:desktop:instance` for two actual Electron processes with an isolated temporary profile and mission arguments, verifying the second launch reuses the initial window. Shortcut dispatch tests simulate key events. Manual Windows Explorer and taskbar appearance checks remain outstanding.

## Electron security hardening

The `app://mapcore` protocol now sends a restrictive Content Security Policy, hashes the trusted inline editor script, uses explicit MIME types and `nosniff`, and serves only approved JavaScript entry points and known asset types. Inline event handlers, eval, frames, workers, webviews, unsolicited windows, remote renderer requests and browser/device permissions are blocked. Inline styles and local blob/data images and buffers remain supported for the existing UI and GLTF loader. Event List printing uses a separate script-disabled window with escaped text rather than a renderer-created popup.

All IPC requests must originate from the registered editor window and its main frame at the exact editor URL. File access is limited to opaque capability handles issued by the native dialog, trusted drop or command line. The file service validates names, types, handle syntax, canonical parent directories, sidecar schema, and payload sizes. Writes/dialogs are serialized per editor window; reference dependencies must be declared in the GLB JSON and remain within the model directory. The current limits are 64 MiB per mission/TIL, 512 MiB per external asset, 1 MiB per reference sidecar, 16 MiB for the GLB JSON chunk and 4096 handles per window. Large local game assets served by the protocol are streamed, not subjected to mission IPC limits.

Run `npm run test:security` for actual renderer enforcement tests, and `npm run test:platform` for filesystem and IPC origin validation. The security tests deliberately attempt blocked operations, so expected errors may appear in the terminal. This is defense in depth, not a formal security audit; the local application installation/resource pack must be trusted. Packaged code integrity, executable fuses and distribution are addressed during packaging. Manual native print-dialog testing and hostile filesystem race testing remain outstanding.

## Windows portable distribution

Build on Windows x64 with Node.js 24 (Forge 8 requires Node >=22.13): `npm ci`, then `npm run make`. The generated distribution is in `release/BHD MapCore-win32-x64/` and the ZIP in `release/make/zip/win32/x64/`. `npm run package` builds only the unpacked directory; `npm run test:package` verifies the packaged executable from a different working directory. Users extract the complete ZIP and launch `BHD MapCore.exe`; no separate Node.js, npm, Electron or local HTTP server is required. Do not move only the executable. Preferences are still stored in the user's AppData profile, not the portable directory. No installer, registry associations or Authenticode signature are supplied.

The package includes trusted editor code, renderer scripts and the Three.js bundle/license in `resources/app.asar`. Game data is staged from the existing local `resources/BHD` tree and copied to `resources/BHD` beside the ASAR; unknown file types and development files are excluded. The build requires the existing local asset pack. Verify permission to redistribute original game assets before publishing the ZIP publicly. The package is currently a local test build, not a public release. `release/` and `.packaging/` are ignored by Git. The staging directory is recreated for packaging and removed automatically after a successful package. The current Windows build always uses the standard release directory.

Electron Forge 8 packages Windows x64 and applies fuses for ASAR integrity, ASAR-only loading and cookie encryption; RunAsNode, Node options/CLI inspection and extra file protocol privileges are disabled. Development-only test switches are not enabled in the packaged executable, except the read-only `--packaged-smoke` verification. A transitive build dependency (`tar`) is overridden to 8.1.4 after npm audit reported issues in its previous version; it is not shipped in the ASAR. The app is unsigned, so Windows may show a SmartScreen warning. Full regression/performance testing and public release readiness are deferred to stage 12.

## Release validation (stage 12)

The Windows 0.1.0 local release candidate completes the migration plan. Run `npm run test:regression` to exercise the full suite, including all ten example mission codec roundtrips and TIL content checks. The desktop companion save path now permits a valid empty TIL after removing all tiles. `npm run benchmark:desktop` compares Chrome and Electron using local assets, aligned viewport and draw workload; the benchmark measures GPU-synchronized frame throughput, private process memory and system-wide GPU memory change, not display FPS or per-process VRAM. Results and limitations are documented in `knowledge_base/electron-release-validation.md` and `knowledge_base/electron-benchmark.json`. WebGL 2 remains the automatic default. `npm run make` also generates the ZIP SHA-256 sidecar. Public distribution remains subject to game asset rights, unsigned executable warnings and the outstanding manual/clean-machine checks.

### 0.1.2 GLB helper fix

The supplemental `resources/BHD/items_lists/otheritems.js` catalog is plain item-definition data despite its extension. It is explicitly served as text/plain (with nosniff) and included in the packaged resource tree. Previously the restrictive allowlist omitted it, preventing correct helper/sound model mappings. The resource smoke test now verifies the supplemental definitions and actual helper instances, and the offline graphics test draws all eight nonempty bundled GLB models on both backends. The thirteen intentionally empty effect GLBs are not geometric models. The pointer-lock fix from 0.1.1 remains included.

### 0.1.3 Plain-text item definitions

The item catalogs now use `resources/BHD/items_lists/items.def` and `otheritems.def`, loaded through the same text-resource adapter as `weapon.def` and `addeweap.def`. The main catalog's former JavaScript template string was extracted without changing its decoded content; the supplemental catalog was renamed byte-for-byte. Both files are packaged as data in the external BHD resource tree and served as text/plain with nosniff. The obsolete script allowlist entry and special supplemental JavaScript-suffix exception were removed. Browser file mode loads the catalogs after Set Editor Folder, and Electron and hosted web mode load them at startup. The smoke test verifies all 921 item definitions, helper mappings, and real model instances.
