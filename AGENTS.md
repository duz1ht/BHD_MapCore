# BHD MapCore: development instructions

## Windows builds and release directory

- After every source change, compile the updated application automatically, without waiting for a separate build request. Follow the running-application safety check below.

- Always build the current Windows x64 application into `release/BHD MapCore-win32-x64/`. The executable must be `release/BHD MapCore-win32-x64/BHD MapCore.exe`.
- Before compiling or replacing a packaged build, check whether BHD MapCore is running, including any previous packaged version and development instances of this project. If it is running, ask the user in Portuguese to save any unsaved work and close the application. Stop before packaging and wait for the user's confirmation, then verify that it is no longer running.
- Never forcibly terminate the user's editor, close it without permission, or bypass the close requirement by creating alternative release directories.
- Replace the previous build in the standard release directory using `npm run package`. Do not create separate folders for individual fixes or versions, including via `MAPCORE_RELEASE_DIR`.
- Increment the application version for each new build, including small changes (normally a patch increment; use the appropriate semantic version increment for larger changes). Keep `package.json` and `package-lock.json` synchronized, for example with `npm version patch --no-git-tag-version`. Do not create commits or tags unless requested.
- Use Git for source history instead of keeping duplicate packaged builds. Do not delete existing builds or distribution archives without the user's approval.
- Generate a ZIP distribution and its SHA-256 checksum using `npm run make` only when the user explicitly requests a distribution package. A routine development build does not require a ZIP.
- Run relevant regression tests and validate the updated packaged executable with `npm run test:package` before reporting a successful build. Report any failed tests or unverified behavior honestly.
- Report the new version and the standard executable path after a successful build. If the application is still running, report that compilation is blocked rather than claiming a new build exists.
