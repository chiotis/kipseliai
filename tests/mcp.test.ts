// Exercises every MCP tool against a repo that reads and writes this working tree.
// Run: npm test. It works on a temporary copy of content/, unless IN_TREE=1 (then it edits this
// working tree, so the result can be built and looked at; undo with git afterwards).
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools, type Bundle } from '../netlify/lib/tools';
import type { Repo } from '../netlify/lib/github';

import os from 'node:os';
const bundle0 = JSON.parse(fs.readFileSync('netlify/generated/content.json', 'utf8'));
if (!process.env.IN_TREE) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kipseli-test-'));
  fs.cpSync('content', path.join(tmp, 'content'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'public'));
  process.chdir(tmp);
}
const commits: string[] = [];
const repo: Repo = {
  async read(p) { return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; },
  async exists(p) { return fs.existsSync(p); },
  async list(d) { return fs.readdirSync(d); },
  async transact(message, _author, build) {
    const changes = await build(this.read);
    for (const c of changes) { fs.mkdirSync(path.dirname(c.path), { recursive: true }); fs.writeFileSync(c.path, c.content); }
    commits.push(message);
    return { sha: 'test', url: 'https://example/commit' };
  },
  async recent() { return commits.map((m) => ({ sha: 'test', message: m, author: 'Test', date: '', url: '' })); },
};

const bundle = bundle0 as Bundle;
const pdf = Buffer.from('%PDF-1.4 test');
const fakeFetch = (async () => new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Πράξη Ένταξης τεστ.pdf')}` } })) as any;

const server = new McpServer({ name: 'kipseli', version: 'test' });
registerTools(server, { repo, bundle, staff: { name: 'Δοκιμή', email: 't@example.org', key: 'k'.repeat(32) }, site: 'https://kipseli.eu', fetch: fakeFetch });
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(a);
const client = new Client({ name: 'test', version: '1' });
await client.connect(b);

const call = async (name: string, args: any = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

const tools = (await client.listTools()).tools.map((t) => t.name);
console.log('tools:', tools.join(', '));

const programs = await call('list_programs');
assert.equal(programs.length, 20);
const arta = await call('get_program', { slug: 'arta' });
assert.equal(arta.steps.length, 6);

const up = await call('upload_file_from_url', { url: 'https://example.org/x.pdf' });
assert.match(up.path, /^\/wp-content\/uploads\/\d{4}\/\d{2}\/Πράξη-Ένταξης-τεστ\.pdf$/);
assert.ok(fs.existsSync('public' + up.path));

await call('update_program_step', { slug: 'arta', step: 6, status: 'done' });
await call('update_program_step', { slug: 'arta', step: 3, links: [up.path] });
await call('update_program', { slug: 'arta', intro_html: 'Πρώτη παράγραφος.\n\nΔεύτερη <script>alert(1)</script> παράγραφος.' });
const arta2 = await call('get_program', { slug: 'arta' });
assert.equal(arta2.steps[5].status, 'done');
assert.equal(arta2.steps[2].links[0].file, up.path);
assert.ok(!arta2.intro_html.includes('<script'));

const created = await call('create_project', {
  program: 'arta', title: 'Ανάπλαση πλατείας Κιλκίς', position: 1, budget_eur: 1250000,
  final_beneficiary: 'Δήμος Αρταίων', stages: { inclusion: true }, inclusion_decision_url: up.path,
  status_html: 'Η μελέτη ολοκληρώθηκε.', funding_programme_terms: ['ΒΑΑ ΑΡΤΑΣ'],
});
assert.equal(created.slug, 'anaplasi-plateias-kilkis');
const arta3 = await call('get_program', { slug: 'arta' });
assert.equal(arta3.projects[0], created.slug);

await call('update_project', { slug: created.slug, stages: { tender: true }, gallery: [{ src: up.path, alt: 'x' }], next_step_html: 'Δημοπράτηση.' });
const proj = await call('get_project', { slug: created.slug });
assert.equal(proj.identity.budget, '€1,250,000.00');
assert.equal(proj.stages.tender, true);
assert.equal(proj.documents[0].label, 'Πράξη Ένταξης');

const theatres = await call('list_theatres', { search: 'δωδων' });
assert.ok(theatres.length >= 1, 'search finds Dodona');
await call('update_theatre', { slug: theatres[0].slug, at_a_glance: { excavations: true }, status_html: 'Σε εξέλιξη.' });

const found = await call('list_projects', { program: 'arta' });
assert.ok(found.length > 0);
const recent = await call('list_recent_changes');
assert.ok(recent.length >= 6);
const bad: any = await client.callTool({ name: 'get_project', arguments: { slug: 'nope' } });
assert.equal(bad.isError, true);

const prog = await call('create_program', {
  title: 'Β.Α.Α. Λάρισας', category: 'baa', intro_html: 'Νέο πρόγραμμα.', home_position: 2,
  map_marker: { lat: 39.639, lon: 22.419 }, map_regions: ['larisas'],
});
assert.equal(prog.slug, 'vaa-larisas');
const p2 = await call('get_program', { slug: prog.slug });
assert.equal(p2.home_order, 2);
assert.equal(p2.steps.length, 6);
assert.equal(p2.map.marker.kind, 'baa');
const second = await call('get_program', { slug: 'trilogia-tis-attikis-athina-elefsina-lavrio' });
assert.equal(second.home_order, 3, 'others shift down');
await call('update_program', { slug: 'evia-meta', show_on_home: true, map_regions: ['evoiameta', 'skyros'] });
assert.equal((await call('get_program', { slug: 'evia-meta' })).home_order, 19);
const regions = await call('list_map_regions');
assert.ok(regions.find((r: any) => r.id === 'larisas'));
const th = await call('create_theatre', { title: 'Αρχαίο θέατρο Αλφα', status_html: '<p>Σε <b>μελέτη</b>.</p>', at_a_glance: { excavations: true } });
assert.equal(th.slug, 'archaio-theatro-alfa');
const th2 = await call('get_theatre', { slug: th.slug });
assert.ok(th2.status_html.includes('Σε μελέτη.') && !th2.status_html.includes('<p>'));

fs.writeFileSync('/tmp/mcp-test-result.json', JSON.stringify({ project: created.slug, theatre: theatres[0].slug, upload: up.path }));
console.log('all tool checks passed', { project: created.slug, theatre: theatres[0].slug });
process.exit(0);
