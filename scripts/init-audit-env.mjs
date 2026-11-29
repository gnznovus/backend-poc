import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const fixtureDir = new URL('../local-fixtures/', import.meta.url);
const secret = () => randomBytes(32).toString('hex');
const keys = [
  { id: 'audit_renderer', key: secret(), scopes: ['browser:inspect', 'catalog:read', 'usage:read'] },
  { id: 'audit_reader', key: secret(), scopes: ['catalog:read'] },
];
await mkdir(fixtureDir, { recursive: true });
await writeFile(new URL('../.env', import.meta.url),
  `SYNDAMORPH_POC_API_KEY=${secret()}\nSYNDAMORPH_POC_CONSUMER_KEYS_JSON='${JSON.stringify(keys)}'\n`,
  { flag: 'wx', mode: 0o600 }).catch(error => {
  if (error.code !== 'EEXIST') throw error;
  console.log('Kept the existing .env. Use local audit credentials with no ai:execute scope.');
});
if (process.argv[2]) {
  await copyFile(process.argv[2], fileURLToPath(new URL('GEN-000002.json', fixtureDir)), constants.COPYFILE_EXCL);
}
console.log('Local audit configuration ready.');
