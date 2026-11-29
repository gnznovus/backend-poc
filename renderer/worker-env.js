'use strict';

// Browser workers need OS runtime settings and the browser installation. Keep
// provider credentials, consumer keys, proxies and Node preloads in the parent.
const runtimeVariables = new Set([
    'PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT',
    'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'LD_LIBRARY_PATH', 'PLAYWRIGHT_BROWSERS_PATH',
    'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
]);

function browserProcessEnvironment(source) {
    return Object.fromEntries(Object.entries(source).filter(([name]) => runtimeVariables.has(name.toUpperCase())));
}

module.exports = { browserProcessEnvironment };
