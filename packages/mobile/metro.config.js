// Metro configuration for the Rota mobile app.
//
// `@rota/shared` is a workspace package whose package.json points at a built `dist/` folder.
// - If that build exists (the usual monorepo setup), Metro resolves the package normally.
// - If it does not (the standalone mobile export, or a monorepo checkout before `shared` is built),
//   Metro uses the TypeScript source instead: `@rota/shared` maps to `<package>/src/index.ts`, and
//   Node-style relative imports inside that folder such as `./money.js` map to `./money.ts`.
// See scripts/sharedSource.js for how the package is located. Nothing in `shared/` is changed.
// (`@rota/shared/router` is server-only, uses `node:crypto`, and is not imported by the app.)

const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');
const { findSharedPackage } = require('./scripts/sharedSource');

const config = getDefaultConfig(__dirname);
const shared = findSharedPackage(__dirname);

if (!shared.hasDist && shared.srcEntry) {
  const { srcDir, srcEntry } = shared;

  // In a monorepo the package can sit outside this app folder; make sure Metro watches it.
  const watchFolders = config.watchFolders || [];
  const insideApp = srcDir.startsWith(fs.realpathSync(__dirname));
  if (!insideApp && !watchFolders.some((folder) => srcDir.startsWith(path.resolve(folder)))) {
    config.watchFolders = [...watchFolders, shared.pkgDir];
  }

  const upstreamResolveRequest = config.resolver.resolveRequest;

  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName === '@rota/shared') {
      return { type: 'sourceFile', filePath: srcEntry };
    }

    let origin = context.originModulePath || '';
    try {
      origin = origin ? fs.realpathSync.native(origin) : '';
    } catch {
      // Virtual or generated modules have no real path; leave them to the default resolver.
    }
    if (origin.startsWith(srcDir) && moduleName.startsWith('.') && moduleName.endsWith('.js')) {
      const candidate = path.resolve(path.dirname(origin), moduleName.replace(/\.js$/, '.ts'));
      if (fs.existsSync(candidate)) {
        return { type: 'sourceFile', filePath: candidate };
      }
    }

    return upstreamResolveRequest
      ? upstreamResolveRequest(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = config;
