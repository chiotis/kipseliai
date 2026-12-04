// Prints a STAFF_KEYS entry with a fresh random key: node scripts/staff_key.mjs "Name" email@example.org
import { randomBytes } from 'node:crypto';
const [name, email = ''] = process.argv.slice(2);
if (!name) { console.error('Usage: npm run staff-key -- "Name" email@example.org'); process.exit(1); }
const key = randomBytes(24).toString('base64url');
console.log(JSON.stringify({ name, email, key }));
console.log(`\nConnector URL for ${name}: https://kipseli.eu/mcp/${key}`);
