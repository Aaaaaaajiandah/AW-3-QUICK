import { runScala } from './scala.mjs';
import { readFile } from 'node:fs/promises';

if (!process.argv.includes('--built')) await import('./build.mjs');

const localAdmin = await readFile(new URL('../.aw3/local-admin.verifier', import.meta.url), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
await runScala('run', { AW3_INBOX_ADDRESS: undefined,
  AW3_LOCAL_ADMIN_VERIFIER: process.env.AW3_LOCAL_ADMIN_VERIFIER ?? localAdmin?.trim() });
