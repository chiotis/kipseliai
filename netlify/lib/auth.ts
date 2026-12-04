// Staff connector keys. Set STAFF_KEYS in Netlify to a JSON list:
//   [{"name":"Μαρία Π.","email":"maria@diazoma.gr","key":"<long random key>"}]
// Generate a key with: npm run staff-key -- "Μαρία Π." maria@diazoma.gr
import { timingSafeEqual } from 'node:crypto';

export interface Staff { name: string; email: string; key: string }

export function staffList(raw: string | undefined): Staff[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return (Array.isArray(list) ? list : []).filter((s) => s && typeof s.key === 'string' && s.key.length >= 24 && s.name);
  } catch {
    return [];
  }
}

export function findStaff(list: Staff[], key: string | null | undefined): Staff | null {
  if (!key) return null;
  const k = Buffer.from(key);
  for (const s of list) {
    const b = Buffer.from(s.key);
    if (b.length === k.length && timingSafeEqual(b, k)) return { ...s, email: s.email || 'staff@kipseli.eu' };
  }
  return null;
}

/** The key comes from the URL (/mcp/<key>), a ?key= parameter, or an Authorization: Bearer header. */
export function keyFrom(req: Request, pathKey?: string): string | null {
  if (pathKey) return pathKey;
  const u = new URL(req.url);
  const q = u.searchParams.get('key');
  if (q) return q;
  const h = req.headers.get('authorization') || '';
  return /^Bearer\s+(.+)$/i.exec(h)?.[1]?.trim() || null;
}
