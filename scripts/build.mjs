import { cp, glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');

await mkdir(output, { recursive: true });
await Promise.all([
  cp(join(root, 'index.html'), join(output, 'index.html')),
  cp(join(root, 'public'), join(output, 'public'), { recursive: true }),
]);

for await (const source of glob('src/**/*.{ts,css}', { cwd: root })) {
  const isScript = extname(source) === '.ts';
  const target = join(output, isScript ? source.replace(/\.ts$/, '.js') : source);
  await mkdir(dirname(target), { recursive: true });
  if (!isScript) {
    await cp(join(root, source), target);
    continue;
  }

  const code = await readFile(join(root, source), 'utf8');
  const javascript = stripTypeScriptTypes(code).replace(/(from\s+['"][^'"]+)\.ts(['"])/g, '$1.js$2');
  await writeFile(target, javascript);
}
