import path from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);
const { findSharedPackage } = require('./scripts/sharedSource.js') as {
  findSharedPackage: (root: string) => { srcEntry: string | null };
};

// Tests run against the `@rota/shared` TypeScript source wherever the package lives
// (local `./shared` in the standalone export, the workspace package in the monorepo).
const sharedSource = findSharedPackage(__dirname).srcEntry;

// Test harness for the mobile package.
// - `@rota/shared` resolves to its TypeScript source (located by scripts/sharedSource.js).
// - `react-native` resolves to `react-native-web`, because the real package ships Flow source
//   that Node cannot parse. Tests here only need its plain JS surface (Platform, StyleSheet).
// - React Native UI libraries are inlined so the alias applies inside them (component render test).
// - The inline tsconfig stops esbuild from reading `shared/tsconfig.json`, which extends a
//   monorepo base config that is not part of this export.
export default defineConfig({
  esbuild: {
    tsconfigRaw: JSON.stringify({ compilerOptions: { jsx: 'react-jsx', strict: true } }),
  },
  define: {
    __DEV__: 'true',
  },
  resolve: {
    // react-native-web convention: prefer platform `.web` files (react-native-svg ships them).
    extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
    alias: [
      ...(sharedSource ? [{ find: /^@rota\/shared$/, replacement: sharedSource }] : []),
      { find: /^react-native$/, replacement: 'react-native-web' },
      // Use the ESM builds; their CommonJS builds require('react-native') outside the alias.
      { find: /^react-native-svg$/, replacement: path.resolve(__dirname, 'node_modules/react-native-svg/lib/module/index.js') },
      {
        find: /^react-native-safe-area-context$/,
        replacement: path.resolve(__dirname, 'node_modules/react-native-safe-area-context/lib/module/index.js'),
      },
      {
        find: /^react-native\/Libraries\/Utilities\/codegenNativeComponent$/,
        replacement: path.resolve(__dirname, 'src/__tests__/__stubs__/codegenNativeComponent.ts'),
      },
      {
        find: /^react-native-nitro-google-signin$/,
        replacement: path.resolve(__dirname, 'src/__tests__/__stubs__/nitroGoogleSignIn.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/__tests__/**/*.test.ts'],
    environment: 'node',
    // Inline React Native libraries so the react-native -> react-native-web alias reaches them.
    server: {
      deps: {
        inline: [/lucide-react-native/, /react-native-svg/, /react-native-web/, /react-native-safe-area-context/, /expo-modules-core/],
      },
    },
  },
});
