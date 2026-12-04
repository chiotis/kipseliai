// Upload page for staff: https://kipseli.eu/upload/<personal key>
// The browser sends the file in 4 MB parts (function requests are capped at 6 MB),
// which wait in Netlify Blobs until the last part arrives; then the file is committed
// to public/wp-content/uploads/YYYY/MM/ and its path is shown for Claude.
import type { Config, Context } from '@netlify/functions';
import { getStore } from '@netlify/blobs';
import { findStaff } from '../lib/auth';
import { setup } from '../lib/env';
import { saveUpload } from '../lib/tools';
import { safeFileName } from '../lib/text';
import { uploadPage } from '../lib/upload-page';

const MAX = 40 * 1024 * 1024;
const PART = 4 * 1024 * 1024;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default async (req: Request, context: Context) => {
  let cfg;
  try { cfg = setup(); } catch (e: any) { return json(500, { error: e.message }); }
  const staff = findStaff(cfg.staff, context.params?.key);
  if (!staff) return new Response('Not found', { status: 404 });
  const action = context.params?.action;
  const u = new URL(req.url);

  if (req.method === 'GET' && !action) {
    return new Response(uploadPage(staff.name, PART, MAX), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
    });
  }
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const id = u.searchParams.get('id') || '';
  if (!/^[a-z0-9-]{8,64}$/.test(id)) return json(400, { error: 'Bad upload id' });
  const store = getStore({ name: 'uploads', consistency: 'strong' });

  if (action === 'part') {
    const n = Number(u.searchParams.get('n'));
    if (!Number.isInteger(n) || n < 0 || n * PART >= MAX) return json(400, { error: 'Bad part number' });
    const body = await req.arrayBuffer();
    if (body.byteLength > PART) return json(413, { error: 'Part too large' });
    await store.set(`${id}/${n}`, body);
    return json(200, { ok: true });
  }

  if (action === 'finish') {
    const parts = Number(u.searchParams.get('parts'));
    const name = safeFileName(u.searchParams.get('name') || 'file.pdf');
    if (!Number.isInteger(parts) || parts < 1 || parts * PART > MAX + PART) return json(400, { error: 'Bad part count' });
    const chunks: Uint8Array[] = [];
    for (let n = 0; n < parts; n++) {
      const b = await store.get(`${id}/${n}`, { type: 'arrayBuffer' });
      if (!b) return json(400, { error: `Part ${n + 1} is missing. Please try again.` });
      chunks.push(new Uint8Array(b));
    }
    const size = chunks.reduce((s, c) => s + c.length, 0);
    if (size > MAX) return json(413, { error: 'The file is larger than 40 MB.' });
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.length; }
    const path = await saveUpload(cfg.repo, name, bytes, { name: staff.name, email: staff.email },
      (s) => `${s}\n\nVia the Kipseli upload page by ${staff.name}.`);
    await Promise.all(chunks.map((_, n) => store.delete(`${id}/${n}`)));
    return json(200, { path, url: cfg.site + path });
  }
  return json(404, { error: 'Unknown action' });
};

export const config: Config = {
  path: ['/upload/:key', '/upload/:key/:action'],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
