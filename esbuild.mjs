import { rm } from 'node:fs/promises';
import { build, context } from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

if (!watch) {
  await rm('dist', { recursive: true, force: true });
}

const shared = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'inline',
  logLevel: 'info',
  logLimit: 20,
};

const extensionOptions = {
  ...shared,
  entryPoints: ['src/extension.ts'],
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
};

const webviewOptions = {
  ...shared,
  entryPoints: ['src/webview/main.ts'],
  platform: 'browser',
  format: 'esm',
  target: 'chrome120',
  outdir: 'dist/webview',
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  splitting: true,
  loader: { '.css': 'css' },
  assetNames: 'assets/[name]-[hash]',
  define: {
    'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development'),
  },
};

if (watch) {
  const extensionContext = await context(extensionOptions);
  const webviewContext = await context(webviewOptions);
  await Promise.all([extensionContext.watch(), webviewContext.watch()]);
  console.log('[esbuild] watching extension and webview...');
} else {
  await build(extensionOptions);
  await build(webviewOptions);
}
