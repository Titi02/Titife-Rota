// Locates the `@rota/shared` package for Metro and Vitest, wherever it lives.
//
// - In the full monorepo, `@rota/shared` is a workspace package linked into node_modules. If it has
//   been built (`dist/index.js` exists), the normal package resolution is used and nothing is aliased.
// - If it has not been built, or in the standalone mobile export (where `./shared` is a local copy),
//   the TypeScript source at `<package>/src/index.ts` is used instead.
//
// Returns { pkgDir, srcDir, srcEntry, hasDist }; any field may be null when not found.

const fs = require('fs');
const path = require('path');

function findSharedPackage(projectRoot) {
  let pkgDir = null;
  try {
    const pkgJson = require.resolve('@rota/shared/package.json', { paths: [projectRoot] });
    pkgDir = fs.realpathSync(path.dirname(pkgJson));
  } catch {
    const local = path.join(projectRoot, 'shared');
    if (fs.existsSync(path.join(local, 'package.json'))) pkgDir = fs.realpathSync(local);
  }

  if (!pkgDir) return { pkgDir: null, srcDir: null, srcEntry: null, hasDist: false };

  const srcDir = path.join(pkgDir, 'src');
  const srcEntry = path.join(srcDir, 'index.ts');
  return {
    pkgDir,
    srcDir: fs.existsSync(srcDir) ? srcDir : null,
    srcEntry: fs.existsSync(srcEntry) ? srcEntry : null,
    hasDist: fs.existsSync(path.join(pkgDir, 'dist', 'index.js')),
  };
}

module.exports = { findSharedPackage };
