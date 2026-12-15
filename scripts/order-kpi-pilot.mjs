import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const libRoot = new URL('../lib/', import.meta.url).href;
const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    const target = relative && context.parentURL ? new URL(specifier, context.parentURL) : null;
    return nextResolve(target?.href.startsWith(libRoot) && !/\.[^/]+$/.test(target.pathname)
      ? target.href + '.ts' : specifier, context);
  },
});
const { report } = await import('../lib/order-kpi.ts');
loader.deregister();
export { report };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const reviews = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : {};
    if (!reviews || typeof reviews !== 'object' || Array.isArray(reviews) ||
        Object.values(reviews).some(value => !['clear', 'corrected'].includes(value))) {
      throw new Error('Correction reviews must map order numbers to clear or corrected.');
    }
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    process.stdout.write(JSON.stringify(report(input, reviews), null, 2) + '\n');
  } catch (error) {
    // JSON parse errors can contain order or invoice data. Keep those private.
    process.stderr.write((error instanceof SyntaxError ? 'Could not read the KPI JSON input.' : error.message) + '\n');
    process.exitCode = 1;
  }
}
