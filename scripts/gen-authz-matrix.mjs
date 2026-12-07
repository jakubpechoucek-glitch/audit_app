// Generates the role x permission matrix for docs/authorization-matrix.md from packages/authorization (built output).
import { DEFAULT_ROLES, PERMISSIONS } from '../packages/authorization/dist/index.js';
const roles = DEFAULT_ROLES;
const head = `| Permission | ${roles.map((r) => r.name).join(' | ')} |`;
const sep = `|---|${roles.map(() => ':-:').join('|')}|`;
const rows = Object.entries(PERMISSIONS).map(
  ([k, d]) => `| \`${k}\` – ${d} | ${roles.map((r) => (r.permissions.includes(k) ? '✔' : '')).join(' | ')} |`,
);
console.log([head, sep, ...rows].join('\n'));
