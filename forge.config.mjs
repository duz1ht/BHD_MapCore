import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseVersion, FuseV1Options } from '@electron/fuses';
const root=path.dirname(fileURLToPath(import.meta.url));
const code=[
  '/package.json','/index.html','/platform/filesystem.js',
  ...['main.cjs','preload.cjs','mission-files.cjs','resources.cjs','security.cjs','window-state.cjs','desktop-ux.cjs','mapcore.ico','resources-smoke.cjs','offline-smoke.cjs'].map(name=>'/electron/'+name),
  ...['native/catalog.js','native/native-parser.js','native/native-loader.js','native/environment.js','native/scene-lighting.js','native/terrain-rendering.js','native/renderer-backend.js','vendor/three-r187.js','vendor/THREE-LICENSE.txt'].map(name=>'/resources/BHD/'+name)
];
export default {
  outDir:'release',
  hooks:{postPackage:async()=>{await rm(path.join(root,'.packaging'),{recursive:true,force:true});}},
  packagerConfig:{
    asar:true,
    icon:path.join(root,'electron','mapcore.ico'),
    executableName:'BHD MapCore',
    extraResource:[path.join(root,'.packaging','BHD')],
    ignore:file=>{const rel=file.replace(/\\/g,'/');return !!rel&&!code.some(item=>item===rel||item.startsWith(rel+'/'));},
    prune:false
  },
  makers:[new MakerZIP({},['win32'])],
  plugins:[new FusesPlugin({
    version:FuseVersion.V1,
    [FuseV1Options.RunAsNode]:false,
    [FuseV1Options.EnableCookieEncryption]:true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]:false,
    [FuseV1Options.EnableNodeCliInspectArguments]:false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]:true,
    [FuseV1Options.OnlyLoadAppFromAsar]:true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]:false
  })]
};
