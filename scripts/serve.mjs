import { runScala } from './scala.mjs';

if (!process.argv.includes('--built')) await import('./build.mjs');

await runScala('run', { AW3_INBOX_ADDRESS: undefined });
