import { fileURLToPath } from 'node:url';
import { AccountStore } from '../server/accounts.ts';
import { createAw3Server } from '../server/http.ts';

if (!process.argv.includes('--built')) await import('./build.mjs');

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const database = process.env.AW3_DATABASE || fileURLToPath(new URL('../.aw3/playtest.sqlite', import.meta.url));
const port = Number(process.env.AW3_PORT || 4173);
const daySeconds = Number(process.env.AW3_DAY_SECONDS ?? 86400);
if (!Number.isInteger(daySeconds) || daySeconds < 1 || daySeconds > 86400) {
  throw new Error('AW3_DAY_SECONDS must be a whole number between 1 and 86400.');
}
const store = new AccountStore(database, Date.now, { ownerEmail: process.env.AW3_OWNER_EMAIL, dayMs: daySeconds * 1000 });
const server = createAw3Server(store, root);
server.on('close', () => store.close());
server.listen(port, '127.0.0.1', () => {
  console.log(`AW3 is running at http://127.0.0.1:${server.address().port}`);
  console.log('Development email inbox: npm run inbox -- <school email>');
});
