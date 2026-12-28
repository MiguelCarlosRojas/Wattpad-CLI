/**
 * Compila la distribución pública de Wattpad CLI con modalidad `release`
 * fijada en tiempo de compilación (no modificable por variables de entorno).
 */
const result = await Bun.build({
  entrypoints: ['src/index.ts'],
  outdir: 'dist',
  naming: 'wattpad-cli.[ext]',
  target: 'bun',
  minify: true,
  external: ['playwright-core'],
  define: {
    __WATTPAD_BUILD_FLAVOR__: JSON.stringify('release'),
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

console.log(`Release build ready: ${result.outputs.map((o) => o.path).join(', ')}`);
export {};
