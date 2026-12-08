import { runScala } from './scala.mjs';

const email = process.argv[2];
if (!email) {
  console.error('Enter a school email.');
  process.exitCode = 1;
} else await runScala('run', { AW3_INBOX_ADDRESS: email });
