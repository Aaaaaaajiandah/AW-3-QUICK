import { fileURLToPath } from 'node:url';
import { AccountStore, schoolEmail } from '../server/accounts.ts';

try {
  const email = schoolEmail(process.argv[2]);
  const database = process.env.AW3_DATABASE || fileURLToPath(new URL('../.aw3/playtest.sqlite', import.meta.url));
  const store = new AccountStore(database);
  try {
    const link = store.latestMail(email);
    if (link) console.log(link);
    else {
      console.error('No unused verification link in the local inbox for that address.');
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
