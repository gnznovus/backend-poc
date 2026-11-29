import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { browserProcessEnvironment } = require('../renderer/worker-env.js');
const rendererRequire = createRequire(new URL('../renderer/package.json', import.meta.url));
const privateLibraries = path.join(root, '.local-browser-libs');

// The deployment already uses this verified install for its generic browser
// capability. Passenger can use a different HOME from the Plesk npm runner.
const pleskCache = '/var/www/vhosts/syndacast.com/subdomains/demo/.cache/ms-playwright';

export function chromiumShellPath(revision, platform = process.platform, arch = process.arch) {
  const directories = {
    linux: arch === 'arm64' ? 'linux-arm64' : 'linux64',
    darwin: arch === 'arm64' ? 'mac-arm64' : 'mac-x64',
    win32: arch === 'arm64' ? 'win-arm64' : 'win64',
  };
  if (!directories[platform]) return null;
  return ['chromium_headless_shell-' + revision, 'chrome-headless-shell-' + directories[platform],
    platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'];
}

export function resolveBrowserCache({ env = process.env, home = env.HOME || env.USERPROFILE || os.homedir(), pinnedRenderer = false } = {}) {
  if (env.PLAYWRIGHT_BROWSERS_PATH === '0' && !env.SYNDAMORPH_RENDERER_BROWSER_CACHE && !env.SYNDAMORPH_POC_BROWSER_CACHE)
    return '0';
  const load = pinnedRenderer ? rendererRequire : require;
  const core = path.dirname(load.resolve('playwright-core/package.json'));
  // The lockfile and Playwright's own browser manifest bind us to the exact revision.
  const registry = load(path.join(core, 'browsers.json'));
  const revision = registry.browsers.find(browser => browser.name === 'chromium-headless-shell')?.revision;
  const executable = chromiumShellPath(revision);
  if (!executable || !/^[0-9]+$/.test(revision)) return null;
  const defaultCache = process.platform === 'win32' ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright') :
    process.platform === 'darwin' ? path.join(home, 'Library', 'Caches', 'ms-playwright') :
      path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
  const candidates = [pinnedRenderer ? env.SYNDAMORPH_RENDERER_BROWSER_CACHE : null,
    env.PLAYWRIGHT_BROWSERS_PATH, env.SYNDAMORPH_POC_BROWSER_CACHE, defaultCache, pleskCache];
  return candidates.find(candidate => {
    if (!candidate || !path.isAbsolute(candidate)) return false;
    try { accessSync(path.join(candidate, ...executable), constants.X_OK); return true; }
    catch { return false; }
  }) ?? null;
}

export function browserWorkerEnvironment({ env = process.env, pinnedRenderer = false } = {}) {
  const result = browserProcessEnvironment(env);
  const cache = resolveBrowserCache({ env, pinnedRenderer });
  if (cache !== null) result.PLAYWRIGHT_BROWSERS_PATH = cache;
  if (process.platform === 'linux' && existsSync(privateLibraries)) {
    const paths = (result.LD_LIBRARY_PATH || '').split(':').filter(Boolean);
    if (!paths.includes(privateLibraries)) result.LD_LIBRARY_PATH = [privateLibraries, ...paths].join(':');
  }
  return result;
}
