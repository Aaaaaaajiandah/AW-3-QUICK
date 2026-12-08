import { runScala } from './scala.mjs';

await import('./build.mjs');
await runScala('test');
