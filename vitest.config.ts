import path from 'node:path';
import { defineConfig } from 'vitest/config';

const mobileRoot = path.resolve(__dirname, 'packages/mobile');

export default defineConfig({
  esbuild: {
    tsconfigRaw: JSON.stringify({ compilerOptions: { jsx: 'react-jsx', strict: true } }),
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/**/src/__tests__/**/*.test.ts'],
    // Default runs must never touch real PostgreSQL or Redis. The live suites
    // remain in the repository for explicitly approved scratch-infrastructure
    // runs only; they are not part of the isolated regression suite.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'packages/server/src/__tests__/integration/**',
      'packages/server/src/__tests__/shift-concurrency.test.ts',
    ],
    testTimeout: 30000,
  },
  resolve: {
    // Match packages/mobile/vitest.config.ts so root-level full-suite runs
    // collect the same mobile test files as package-scoped runs.
    alias: [
      { find: /^react-native$/, replacement: 'react-native-web' },
      {
        find: /^react-native\/Libraries\/Utilities\/codegenNativeComponent$/,
        replacement: path.resolve(
          mobileRoot,
          'src/__tests__/__stubs__/codegenNativeComponent.ts'
        ),
      },
      {
        find: /^react-native-nitro-google-signin$/,
        replacement: path.resolve(mobileRoot, 'src/__tests__/__stubs__/nitroGoogleSignIn.ts'),
      },
    ],
  },
});
