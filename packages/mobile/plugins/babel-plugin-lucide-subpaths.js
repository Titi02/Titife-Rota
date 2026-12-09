/**
 * Local Babel transform plugin that rewrites barrel imports from `lucide-react-native`
 * into direct per-icon subpath imports (`lucide-react-native/icons/<slug>`).
 *
 * Metro does not tree-shake `lucide-react-native`'s 2,000+ icon barrel by default,
 * which pulls ~2,300 unused icon modules (~3.5+ MB of Hermes bytecode) into the APK.
 * This plugin reads the authoritative export table from `lucide-react-native`'s own
 * ESM entrypoint once at build time so every alias (e.g. `CheckCircle2` -> `circle-check`)
 * resolves with 100% accuracy and zero runtime overhead.
 */

const fs = require('node:fs');
const path = require('node:path');

let cachedExportMap = null;

function resolveLucidePackageRoot() {
  const entryPath = require.resolve('lucide-react-native', {
    paths: [path.resolve(__dirname, '..'), path.resolve(__dirname, '..', '..', '..'), process.cwd()],
  });
  let currentDir = path.dirname(entryPath);
  for (let depth = 0; depth < 6; depth += 1) {
    if (fs.existsSync(path.join(currentDir, 'dist', 'esm', 'lucide-react-native.mjs'))) {
      return currentDir;
    }
    const parent = path.dirname(currentDir);
    if (parent === currentDir) break;
    currentDir = parent;
  }
  return null;
}

function loadLucideExportMap() {
  if (cachedExportMap) return cachedExportMap;
  const map = new Map();
  try {
    const pkgRoot = resolveLucidePackageRoot();
    if (!pkgRoot) {
      cachedExportMap = map;
      return map;
    }
    const esmEntry = path.join(pkgRoot, 'dist', 'esm', 'lucide-react-native.mjs');
    const content = fs.readFileSync(esmEntry, 'utf8');
    const lineRegex = /export\s*\{([^}]+)\}\s*from\s*['"]\.\/icons\/([^'"]+)\.mjs['"]/g;
    let match;
    while ((match = lineRegex.exec(content)) !== null) {
      const specifiers = match[1];
      const iconSlug = match[2];
      const asRegex = /default\s+as\s+([A-Za-z0-9_$]+)/g;
      let asMatch;
      while ((asMatch = asRegex.exec(specifiers)) !== null) {
        map.set(asMatch[1], iconSlug);
      }
    }
  } catch {
    // Fall back safely to untouched barrel import if package layout ever changes
  }
  cachedExportMap = map;
  return map;
}

function babelPluginLucideSubpaths({ types: t }) {
  return {
    name: 'rota-lucide-subpaths',
    visitor: {
      ImportDeclaration(importPath) {
        if (importPath.node.source.value !== 'lucide-react-native') {
          return;
        }
        if (importPath.node.importKind === 'type') {
          return;
        }

        const exportMap = loadLucideExportMap();
        if (exportMap.size === 0) {
          return;
        }

        const replacements = [];
        const remainingSpecifiers = [];

        for (const specifier of importPath.node.specifiers) {
          if (
            t.isImportSpecifier(specifier) &&
            specifier.importKind !== 'type' &&
            t.isIdentifier(specifier.imported)
          ) {
            const slug = exportMap.get(specifier.imported.name);
            if (slug) {
              replacements.push(
                t.importDeclaration(
                  [t.importDefaultSpecifier(specifier.local)],
                  t.stringLiteral(`lucide-react-native/icons/${slug}`)
                )
              );
              continue;
            }
          }
          remainingSpecifiers.push(specifier);
        }

        if (replacements.length === 0) {
          return;
        }

        if (remainingSpecifiers.length > 0) {
          replacements.push(
            t.importDeclaration(remainingSpecifiers, t.stringLiteral('lucide-react-native'))
          );
        }

        importPath.replaceWithMultiple(replacements);
      },
    },
  };
}

babelPluginLucideSubpaths.loadLucideExportMap = loadLucideExportMap;
module.exports = babelPluginLucideSubpaths;
