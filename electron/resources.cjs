const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const {resourceType}=require('./security.cjs');

const origin = 'app://mapcore';
const editorURL = origin + '/index.html';

// Only editor entry points and the game resource tree may be served.
function segments(relative) {
  if (typeof relative !== 'string' || !relative || relative.length > 4096)
    throw Error('Invalid resource path');
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' ||
      /[\\:\x00-\x1f<>|" ?*]/.test(part.replace(/ /g, '')) ||
      /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
    throw Error('Invalid resource path');
  return parts;
}

function contained(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) &&
    relative !== '..' && !relative.startsWith('..' + path.sep));
}

function createResourceAccess(appRoot, resourceRoot) {
  async function resolve(relative, resourcesOnly = false) {
    const parts = segments(relative);
    let root, tail;
    if (!resourcesOnly && resourceType(relative)?.startsWith('text/javascript') && relative.startsWith('resources/BHD/')) {
      root=appRoot;tail=parts;
    } else if (parts[0] === 'resources' && parts[1] === 'BHD') {
      root = resourceRoot;
      tail = parts.slice(2);
    } else if (!resourcesOnly && ['index.html', 'platform/filesystem.js'].includes(relative)) {
      root = appRoot;
      tail = parts;
    } else throw Error('Resource path is outside allowed roots');

    const canonicalRoot = await fs.realpath(root);
    const target = await fs.realpath(path.join(root, ...tail));
    if (!contained(canonicalRoot, target)) throw Error('Resource escapes its root');
    return target;
  }

  async function list(relative) {
    const directory = await resolve(relative, true);
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries.filter(entry => entry.isFile() || entry.isDirectory())
      .map(entry => ({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' }));
  }

  return { resolve, list };
}

function registerResourceProtocol(protocol, net, access, policy) {
  protocol.handle('app', async request => {
    try {
      const url = new URL(request.url);
      if (url.protocol !== 'app:' || url.host !== 'mapcore' ||
          url.username || url.password || !['GET', 'HEAD'].includes(request.method))
        return new Response(null, { status: 403 });
      const relative = url.pathname.slice(1).split('/').map(part => {
        const decoded = decodeURIComponent(part);
        if (decoded.includes('/')) throw Error('Invalid encoded separator');
        return decoded;
      }).join('/');
      const type=resourceType(relative);
      if(!type)return new Response(null,{status:404});
      const file = await access.resolve(relative);
      if (!(await fs.stat(file)).isFile()) return new Response(null, { status: 404 });
      const response=await net.fetch(pathToFileURL(file).href, {method:request.method,headers:request.headers});
      const headers=new Headers(response.headers);
      headers.set('Content-Type',type);
      headers.set('X-Content-Type-Options','nosniff');
      headers.set('Content-Security-Policy',relative==='index.html'?policy:"default-src 'none'; frame-ancestors 'none'; sandbox");
      return new Response(response.body,{status:response.status,headers});
    } catch (_) {
      return new Response(null, { status: 404 });
    }
  });
}

module.exports = { editorURL, createResourceAccess, registerResourceProtocol };
