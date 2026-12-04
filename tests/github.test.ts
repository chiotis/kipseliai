// Checks the GitHub commit sequence (blobs → tree → commit → ref) and the retry when the branch moved.
import assert from 'node:assert/strict';
import { githubRepo } from '../netlify/lib/github';

let head = 'c1', refPatches = 0;
const calls: string[] = [];
const files: Record<string, string> = { 'content/a.json': '{"n":1}' };
const fake = (async (url: string, init: any = {}) => {
  const u = new URL(url); const p = u.pathname.replace('/repos/o/r', ''); const m = init.method || 'GET';
  calls.push(`${m} ${p}`);
  const j = (o: any, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (m === 'GET' && p.startsWith('/git/ref/heads/')) return j({ object: { sha: head } });
  if (m === 'GET' && p.startsWith('/contents/')) {
    const f = files[decodeURIComponent(p.slice('/contents/'.length))];
    return f ? j({ sha: 'b', content: Buffer.from(f).toString('base64') }) : j({}, 404);
  }
  if (m === 'GET' && p.startsWith('/git/commits/')) return j({ tree: { sha: 't0' } });
  if (m === 'POST' && p === '/git/blobs') { assert.equal(JSON.parse(init.body).encoding, 'base64'); return j({ sha: 'blob1' }); }
  if (m === 'POST' && p === '/git/trees') { assert.equal(JSON.parse(init.body).base_tree, 't0'); return j({ sha: 't1' }); }
  if (m === 'POST' && p === '/git/commits') { const b = JSON.parse(init.body); assert.deepEqual(b.parents, [head]); return j({ sha: 'new' }); }
  if (m === 'PATCH' && p.startsWith('/git/refs/heads/')) {
    refPatches++;
    if (refPatches === 1) { head = 'c2'; return j({ message: 'Update is not a fast forward' }, 422); }
    assert.equal(JSON.parse(init.body).force, false);
    return j({ object: { sha: 'new' } });
  }
  throw new Error('unexpected ' + m + ' ' + p);
}) as any;

const repo = githubRepo({ token: 't', repo: 'o/r', branch: 'main', fetch: fake });
assert.equal(await repo.read('content/a.json'), '{"n":1}');
assert.equal(await repo.read('content/missing.json'), null);
let builds = 0;
const r = await repo.transact('msg', { name: 'A', email: 'a@x' }, async (read) => {
  builds++;
  const o = JSON.parse((await read('content/a.json'))!); o.n++;
  return [{ path: 'content/a.json', content: JSON.stringify(o) }];
});
assert.equal(r.sha, 'new');
assert.equal(builds, 2, 'rebuilt on the moved branch');
console.log('github commit flow ok:', calls.filter((c) => !c.startsWith('GET /contents')).join(' | '));
