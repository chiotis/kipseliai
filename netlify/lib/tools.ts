// The MCP tools staff use from Claude to update the observatory.
// Reads come from the repository (fresh); lists come from the content bundled at the last deploy.
// Every change is one commit to the content branch, which Netlify deploys within a couple of minutes.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Program, Project, Theatre, Step, Link } from '../../src/lib/content';
import type { Author, FileChange, Repo } from './github';
import { cleanHtml, euro, safeFileName, slugify, statusText } from './text';
import { MAP_REGIONS, toMapXY, type ProgramMap } from '../../src/lib/map';

export interface Bundle { programs: Program[]; projects: Project[]; theatres: Theatre[]; funding_programmes: string[] }

export interface Ctx {
  repo: Repo;
  bundle: Bundle;
  staff: Author & { key: string };
  site: string; // https://kipseli.eu
  fetch?: typeof fetch;
}

const STEP_KEYS = ['masterplan', 'invitation', 'consultation', 'submission', 'approval', 'calls'] as const;
/** How many document links each program step can show on the page. */
const STEP_LINK_SLOTS: Record<string, number> = { masterplan: 2, invitation: 1, consultation: 1, submission: 1, approval: 1, calls: 0 };
const DOC_LABELS = { call_for_proposals_url: 'Πρόσκληση Υποβολής Προτάσεων', inclusion_decision_url: 'Πράξη Ένταξης' } as const;
const MAX_UPLOAD = 40 * 1024 * 1024;

const programPath = (s: string) => `content/programs/${s}.json`;
const projectPath = (s: string) => `content/projects/${s}.json`;
const theatrePath = (s: string) => `content/theatres/${s}.json`;
const toJson = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}
function fail(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}
function guard<A>(fn: (a: A) => Promise<any>) {
  return async (a: A) => {
    try { return await fn(a); } catch (e: any) { return fail(e?.message || String(e)); }
  };
}

/** Turns "/wp-content/..." or a kipseli.eu URL into the {url, file} pair the pages use. */
function toLink(site: string, input: string, label: string | null = null): Link {
  const v = input.trim();
  const local = v.replace(/^https?:\/\/(www\.)?kipseli\.eu(?=\/)/, '');
  if (local.startsWith('/')) return { label, url: site + local, file: local.startsWith('/wp-content/') ? local : null };
  if (!/^https?:\/\//.test(v)) throw new Error(`Not a link: ${input}. Give a full https:// address or a /wp-content/uploads/... path.`);
  return { label, url: v, file: null };
}

export function registerTools(server: McpServer, ctx: Ctx) {
  const { repo, bundle, site } = ctx;
  const author: Author = { name: ctx.staff.name, email: ctx.staff.email };
  const msg = (summary: string) => `${summary}\n\nVia the Kipseli MCP connector by ${ctx.staff.name}.`;
  const pageUrl = (kind: string, slug: string) => `${site}/${kind}/${slug}/`;
  const LIVE = 'Saved. The public page updates in about 2 minutes, after Netlify rebuilds the site.';

  async function readJson<T>(read: (p: string) => Promise<string | null>, path: string, what: string): Promise<T> {
    const t = await read(path);
    if (t == null) throw new Error(`No ${what} found at ${path}. Use the list tools to find the right slug.`);
    return JSON.parse(t) as T;
  }
  const touch = (o: any) => { if (o.wp) o.wp.modified = new Date().toISOString().slice(0, 19); };

  const html = z.string().describe('Simple HTML (<p>, <strong>, <a>, <ul>) or plain text; blank lines start new paragraphs. Empty string removes the section.');
  const optHtml = html.optional();

  // ---------------------------------------------------------------- programs

  server.registerTool('list_programs', {
    title: 'List programmes',
    description: 'Lists every programme (Ο.Χ.Ε. / Β.Α.Α.) with its slug, the status of its 6 steps and how many projects it shows. Reflects the site as last deployed.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, guard(async () => ok(bundle.programs
    .slice().sort((a, b) => a.title.localeCompare(b.title, 'el'))
    .map((p) => ({
      slug: p.slug, title: p.title, category: p.category_label,
      steps: p.steps.map((s) => `${s.n}:${s.status === 'done' ? '✓' : '·'}`).join(' '),
      projects: p.projects.length, on_home_page: p.home_order != null, url: pageUrl('program', p.slug),
    })))));

  server.registerTool('get_program', {
    title: 'Read a programme',
    description: 'Full current content of one programme: intro text, the 6 steps with status and document links, and its projects in display order.',
    inputSchema: { slug: z.string() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ slug }) => {
    const p = await readJson<Program>(repo.read, programPath(slug), 'programme');
    return ok({ ...p, url: pageUrl('program', slug), step_link_slots: STEP_LINK_SLOTS });
  }));

  const CATEGORY = { oxe: { label: 'O.Χ.Ε.', wp: 3 }, baa: { label: 'Β.Α.Α.', wp: 5 } } as const;
  const STEP_TITLES = [
    'Εκπόνηση Στρατηγικού Σχεδιασμού (Masterplan)',
    'Πρόσκληση από την Ειδική Υπηρεσία Διαχείρισης (ΕΥΔ) προς τον Χωρικό Φορέα',
    'Δημόσια Διαβούλευση',
    'Υποβολή τελικού Στρατηγικού Σχεδίου (Masterplan) από τον Χωρικό Φορέα προς την ΕΥΔ',
    'Αξιολόγηση και Έγκριση Προγράμματος από την ΕΥΔ',
    'Προσκλήσεις έργων και δράσεων προς τους Δικαιούχους',
  ];
  const regionIds = Object.keys(MAP_REGIONS) as [string, ...string[]];
  const programFields = {
    intro_html: optHtml,
    category: z.enum(['oxe', 'baa']).optional().describe('oxe = Ολοκληρωμένη Χωρική Επένδυση (Ο.Χ.Ε.), baa = Βιώσιμη Αστική Ανάπτυξη (Β.Α.Α.)'),
    show_on_home: z.boolean().optional().describe('List it on the home page (with its 6-step progress bar).'),
    home_position: z.number().int().min(1).optional().describe('Place in the home page list, 1 = first. Implies show_on_home.'),
    map_regions: z.array(z.enum(regionIds)).optional().describe('Regional units coloured on the home page map and linking to this programme. See list_map_regions. [] removes them.'),
    map_marker: z.union([
      z.object({ lat: z.number(), lon: z.number() }),
      z.object({ x: z.number(), y: z.number() }),
      z.null(),
    ]).optional().describe('A round city marker on the map, usually for a Β.Α.Α. city: give the city\'s latitude/longitude. null removes it.'),
    map_marker_color: z.enum(['gold', 'green']).optional().describe('gold = Β.Α.Α., green = Ο.Χ.Ε./Β.Α.Α. (map legend). Default: gold for Β.Α.Α., green for Ο.Χ.Ε.'),
    map_label: z.string().nullable().optional().describe('Name shown when hovering the map; defaults to the title.'),
  };

  /** Applies programme fields; returns other programme files that changed (home page order). */
  async function applyProgram(p: Program, a: any, read: (p: string) => Promise<string | null>): Promise<FileChange[]> {
    if (a.title != null) p.title = a.title.trim();
    if (a.intro_html != null) p.intro_html = cleanHtml(a.intro_html);
    if (a.category) {
      p.category = a.category;
      p.category_label = CATEGORY[a.category as 'oxe' | 'baa'].label;
      if (p.wp) (p.wp as any).categories = [CATEGORY[a.category as 'oxe' | 'baa'].wp];
    }
    const map: ProgramMap = p.map ? { ...p.map } : { regions: [], marker: null, label: null };
    if (a.map_regions) map.regions = [...new Set(a.map_regions as string[])];
    if (a.map_marker !== undefined) {
      const m = a.map_marker;
      const kind = (a.map_marker_color ?? (p.category === 'baa' ? 'gold' : 'green')) === 'gold' ? 'baa' : 'mixed';
      map.marker = m == null ? null : ('lat' in m ? { ...toMapXY(m.lat, m.lon), kind } : { x: Math.round(m.x), y: Math.round(m.y), kind });
    } else if (a.map_marker_color && map.marker) map.marker = { ...map.marker, kind: a.map_marker_color === 'gold' ? 'baa' : 'mixed' };
    if (a.map_label !== undefined) map.label = a.map_label;
    p.map = map;
    touch(p);
    // Home page order: renumber every listed programme 1..n.
    const out: FileChange[] = [];
    const wantHome = a.home_position != null ? true : a.show_on_home;
    if (wantHome === undefined) return out;
    const others: Program[] = [];
    const slugs = (await repo.list('content/programs')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    for (const slug of slugs) {
      if (slug === p.slug) continue;
      const t = await read(programPath(slug));
      if (t) others.push(JSON.parse(t));
    }
    const listed = others.filter((x) => x.home_order != null).sort((x, y) => x.home_order! - y.home_order!);
    if (wantHome) {
      const pos = Math.min(Math.max((a.home_position ?? (p.home_order != null ? listed.filter((x) => x.home_order! < p.home_order!).length + 1 : listed.length + 1)) - 1, 0), listed.length);
      listed.splice(pos, 0, p);
    } else p.home_order = null;
    listed.forEach((x, i) => {
      if (x.home_order !== i + 1) {
        x.home_order = i + 1;
        if (x !== p) out.push({ path: programPath(x.slug), content: toJson(x) });
      }
    });
    return out;
  }

  server.registerTool('update_program', {
    title: 'Edit a programme',
    description: 'Changes a programme: title, introduction, category, whether and where it is listed on the home page, and how it appears on the home page map. Only the fields you pass change.',
    inputSchema: { slug: z.string(), title: z.string().min(2).optional(), ...programFields },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, guard(async (a: any) => {
    const r = await repo.transact(msg(`Update programme ${a.slug}`), author, async (read) => {
      const p = await readJson<Program>(read, programPath(a.slug), 'programme');
      const more = await applyProgram(p, a, read);
      return [{ path: programPath(a.slug), content: toJson(p) }, ...more];
    });
    return ok({ message: LIVE, url: pageUrl('program', a.slug), home: site + '/', commit: r.url });
  }));

  server.registerTool('create_program', {
    title: 'Add a programme',
    description: 'Adds a new programme (Ο.Χ.Ε. or Β.Α.Α.) with the standard 6 steps, all pending. It is listed on the home page (at the end unless home_position is given) and can be shown on the map with map_regions and/or map_marker. Then use update_program_step and create_project.',
    inputSchema: {
      ...programFields,
      title: z.string().min(2),
      category: z.enum(['oxe', 'baa']),
      slug: z.string().regex(/^[a-z0-9-]+$/).optional().describe('Leave empty to build one from the title'),
    },
    annotations: { destructiveHint: false },
  }, guard(async (a: any) => {
    let slug = a.slug || slugify(a.title, 80);
    const r = await repo.transact(msg(`Add programme ${a.title}`), author, async (read) => {
      let s = slug, i = 2;
      while ((await read(programPath(s))) != null) s = `${slug}-${i++}`;
      slug = s;
      const now = new Date().toISOString().slice(0, 19);
      const id = Number(String(Date.now()).slice(-8));
      const p: Program = {
        id, slug, title: a.title.trim(), category: a.category, category_label: CATEGORY[a.category as 'oxe' | 'baa'].label,
        intro_html: '', projects: [], home_order: null,
        steps: STEP_KEYS.map((key, n) => ({ n: n + 1, key, title: STEP_TITLES[n], status: 'pending', note: null, links: [] })),
        wp: { id, link: pageUrl('program', slug), date: now, modified: now, categories: [CATEGORY[a.category as 'oxe' | 'baa'].wp] },
        map: { regions: [], marker: null, label: null },
      };
      const more = await applyProgram(p, { ...a, title: undefined, show_on_home: a.show_on_home ?? true }, read);
      return [{ path: programPath(slug), content: toJson(p) }, ...more];
    });
    return ok({ message: LIVE, slug, url: pageUrl('program', slug), commit: r.url });
  }));

  server.registerTool('list_map_regions', {
    title: 'Map areas',
    description: 'The regional units that can be coloured on the home page map, with the programme(s) currently using each.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, guard(async () => ok(Object.entries(MAP_REGIONS).map(([id, name]) => ({
    id, name, programs: bundle.programs.filter((p) => p.map?.regions.includes(id)).map((p) => p.slug),
  })))));

  server.registerTool('update_program_step', {
    title: 'Update a programme step',
    description: [
      'Marks one of a programme\'s 6 steps done or pending and sets its document links.',
      'Steps: 1 masterplan (Στρατηγικός Σχεδιασμός), 2 invitation (Πρόσκληση ΕΥΔ), 3 consultation (Διαβούλευση), 4 submission (Υποβολή), 5 approval (Έγκριση), 6 calls (Προσκλήσεις έργων).',
      'Links show only on done steps: step 1 shows up to 2, steps 2-5 one each, step 6 none.',
      'A link is a full URL or a /wp-content/uploads/... path from upload_file_from_url or the upload page.',
    ].join(' '),
    inputSchema: {
      slug: z.string(),
      step: z.number().int().min(1).max(6),
      status: z.enum(['done', 'pending']).optional(),
      links: z.array(z.string()).optional().describe('Replaces the step\'s links. [] removes them.'),
      title: z.string().optional().describe('Rarely needed: the step heading shown on the page.'),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, guard(async ({ slug, step, status, links, title }) => {
    const notes: string[] = [];
    const r = await repo.transact(msg(`Programme ${slug}: update step ${step}`), author, async (read) => {
      const p = await readJson<Program>(read, programPath(slug), 'programme');
      const s = p.steps.find((x) => x.n === step) as Step;
      if (status) s.status = status;
      if (title) s.title = title.trim();
      if (links) s.links = links.map((l) => toLink(site, l));
      const slots = STEP_LINK_SLOTS[s.key];
      if (s.links.length > slots) notes.push(`This step shows only ${slots} link(s); the rest are kept but not shown.`);
      if (s.status !== 'done' && s.links.length) notes.push('Links are shown only when the step is done.');
      touch(p);
      return [{ path: programPath(slug), content: toJson(p) }];
    });
    return ok({ message: LIVE, notes, url: pageUrl('program', slug), commit: r.url });
  }));

  server.registerTool('set_program_projects', {
    title: 'Set a programme\'s project list',
    description: 'Sets which projects appear on a programme page and in what order. Pass project slugs. Projects left out stay on the site but are no longer listed on this programme.',
    inputSchema: { slug: z.string(), projects: z.array(z.string()) },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, guard(async ({ slug, projects }) => {
    const r = await repo.transact(msg(`Programme ${slug}: set project list`), author, async (read) => {
      const p = await readJson<Program>(read, programPath(slug), 'programme');
      for (const s of projects) if ((await read(projectPath(s))) == null) throw new Error(`Unknown project slug: ${s}`);
      p.projects = [...new Set(projects)];
      touch(p);
      return [{ path: programPath(slug), content: toJson(p) }];
    });
    return ok({ message: LIVE, url: pageUrl('program', slug), commit: r.url });
  }));

  // ---------------------------------------------------------------- projects (έργα και δράσεις)

  server.registerTool('list_projects', {
    title: 'List projects',
    description: 'Lists projects (έργα και δράσεις) with slug, programme and stage. Filter by programme slug and/or words in the title. Reflects the site as last deployed.',
    inputSchema: { program: z.string().optional(), search: z.string().optional() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ program, search }) => {
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const q = search ? norm(search) : '';
    const stage = (e: Project) => (['completion', 'works', 'tender', 'inclusion'] as const).find((k) => e.stages[k]) || 'maturation';
    return ok(bundle.projects
      .filter((e) => (!program || e.program === program) && (!q || norm(e.title).includes(q) || e.slug.includes(q)))
      .map((e) => ({ slug: e.slug, title: e.title, program: e.program, stage: stage(e), url: pageUrl('ergo', e.slug) })));
  }));

  server.registerTool('get_project', {
    title: 'Read a project',
    description: 'Full current content of one project: stages, maturity checks, identity card, texts, documents and photos.',
    inputSchema: { slug: z.string() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ slug }) => {
    const e = await readJson<Project>(repo.read, projectPath(slug), 'project');
    return ok({ ...e, url: pageUrl('ergo', slug) });
  }));

  const projectFields = {
    title: z.string().min(2).optional(),
    stages: z.object({
      maturation: z.boolean().optional(), inclusion: z.boolean().optional(), tender: z.boolean().optional(),
      works: z.boolean().optional(), completion: z.boolean().optional(),
    }).optional().describe('Progress: maturation (Ωρίμανση), inclusion (Ένταξη), tender (Δημοπράτηση), works (Εκτέλεση), completion (Ολοκλήρωση).'),
    maturation_checks: z.object({
      physical_object: z.boolean().optional(), final_beneficiary: z.boolean().optional(), implementing_body: z.boolean().optional(),
      budget: z.boolean().optional(), timeline: z.boolean().optional(), study: z.boolean().optional(),
    }).optional().describe('Maturity checklist, shown while the project is not yet included (ένταξη).'),
    funding_programme: z.string().optional().describe('Πρόγραμμα Χρηματοδότησης, as shown on the identity card.'),
    funding_programme_terms: z.array(z.string()).optional().describe('Funding tags shown on the programme page cards.'),
    final_beneficiary: z.string().optional().describe('Τελικός Δικαιούχος'),
    implementing_body: z.string().optional().describe('Φορέας Υλοποίησης'),
    budget_eur: z.number().nonnegative().optional().describe('Προϋπολογισμός in euros, e.g. 1250000'),
    timeline: z.string().optional().describe('Χρονοδιάγραμμα'),
    physical_object_html: optHtml.describe('Φυσικό Αντικείμενο'),
    purpose_html: optHtml.describe('Σκοπιμότητα'),
    status_html: z.string().optional().describe('Το Στίγμα (current status): one or two plain sentences. Empty removes it.'),
    next_step_html: z.string().optional().describe('Το Επόμενο Βήμα: one or two plain sentences. Empty removes it.'),
    call_for_proposals_url: z.string().nullable().optional().describe('Document for the "Πρόσκληση Υποβολής Προτάσεων" button; null removes it.'),
    inclusion_decision_url: z.string().nullable().optional().describe('Document for the "Πράξη Ένταξης" button; null removes it.'),
    gallery: z.array(z.object({ src: z.string(), alt: z.string().optional() })).optional().describe('Replaces the photo gallery. Images as /wp-content/uploads/... paths or URLs.'),
  };

  function applyProject(e: Project, a: any, notes: string[]) {
    if (a.title != null) e.title = a.title.trim();
    if (a.stages) Object.assign(e.stages, a.stages);
    if (a.maturation_checks) Object.assign(e.maturation_checks, a.maturation_checks);
    const id = e.identity;
    if (a.funding_programme != null) id.funding_programme = a.funding_programme.trim();
    if (a.final_beneficiary != null) id.final_beneficiary = a.final_beneficiary.trim();
    if (a.implementing_body != null) id.implementing_body = a.implementing_body.trim();
    if (a.timeline != null) id.timeline = a.timeline.trim();
    if (a.budget_eur != null) { id.budget_eur = a.budget_eur; id.budget = euro(a.budget_eur); }
    if (a.funding_programme_terms) {
      e.funding_programme_terms = a.funding_programme_terms.map((t: string) => t.trim()).filter(Boolean);
      const unknown = e.funding_programme_terms.filter((t) => !bundle.funding_programmes.includes(t));
      if (unknown.length) notes.push(`New funding tag(s), not used before: ${unknown.join(', ')}. Known tags: ${bundle.funding_programmes.join(' | ')}`);
    }
    for (const k of ['physical_object_html', 'purpose_html'] as const) if (a[k] != null) e[k] = cleanHtml(a[k]);
    for (const k of ['status_html', 'next_step_html'] as const) if (a[k] != null) e[k] = statusText(a[k]);
    for (const [k, label] of Object.entries(DOC_LABELS)) {
      if (a[k] === undefined) continue;
      e.documents = e.documents.filter((d) => d.label !== label);
      if (a[k]) e.documents.push(toLink(site, a[k], label));
    }
    if (a.gallery) {
      e.gallery = a.gallery.map((g: any) => {
        const l = toLink(site, g.src);
        const src = l.file || l.url!;
        return { src, full: src, alt: g.alt || '' };
      });
    }
  }

  server.registerTool('create_project', {
    title: 'Add a project',
    description: 'Adds a new project (έργο ή δράση) under a programme and lists it at the end of that programme\'s page (or at `position`). Returns the new page address.',
    inputSchema: {
      program: z.string().describe('Programme slug'),
      slug: z.string().regex(/^[a-z0-9-]+$/).optional().describe('Leave empty to build one from the title'),
      position: z.number().int().min(1).optional().describe('Place in the programme list, 1 = first'),
      ...projectFields,
      title: z.string().min(2),
    },
    annotations: { destructiveHint: false },
  }, guard(async (a: any) => {
    const notes: string[] = [];
    let slug = a.slug || slugify(a.title);
    const r = await repo.transact(msg(`Add project ${a.title}`), author, async (read) => {
      const prog = await readJson<Program>(read, programPath(a.program), 'programme');
      let s = slug, i = 2;
      while ((await read(projectPath(s))) != null) s = `${slug}-${i++}`;
      slug = s;
      const now = new Date().toISOString().slice(0, 19);
      const id = Number(String(Date.now()).slice(-8));
      const e: Project = {
        id, slug, title: a.title.trim(), program: a.program, funding_programme_terms: [],
        stages: { maturation: true, inclusion: false, tender: false, works: false, completion: false },
        maturation_checks: { physical_object: true, final_beneficiary: false, implementing_body: false, budget: false, timeline: false, study: false },
        documents: [], gallery: [],
        identity: { funding_programme: '', final_beneficiary: '', implementing_body: '', budget: euro(0), timeline: '', budget_eur: 0 },
        physical_object_html: '', purpose_html: '', status_html: '', next_step_html: '',
        wp: { id, link: pageUrl('ergo', slug), date: now, modified: now, categories: [], money: [] },
      };
      applyProject(e, { ...a, title: undefined }, notes);
      const list = prog.projects.filter((x) => x !== slug);
      list.splice(a.position ? a.position - 1 : list.length, 0, slug);
      prog.projects = list;
      touch(prog);
      return [
        { path: projectPath(slug), content: toJson(e) },
        { path: programPath(a.program), content: toJson(prog) },
      ];
    });
    return ok({ message: LIVE, slug, notes, url: pageUrl('ergo', slug), commit: r.url });
  }));

  server.registerTool('update_project', {
    title: 'Edit a project',
    description: 'Changes a project. Only the fields you pass change. Passing `program` moves it to another programme\'s list.',
    inputSchema: { slug: z.string(), program: z.string().optional(), ...projectFields },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, guard(async (a: any) => {
    const notes: string[] = [];
    const r = await repo.transact(msg(`Update project ${a.slug}`), author, async (read) => {
      const e = await readJson<Project>(read, projectPath(a.slug), 'project');
      const out: FileChange[] = [];
      applyProject(e, a, notes);
      if (a.program && a.program !== e.program) {
        const to = await readJson<Program>(read, programPath(a.program), 'programme');
        if (e.program) {
          const from = await readJson<Program>(read, programPath(e.program), 'programme');
          from.projects = from.projects.filter((x) => x !== e.slug); touch(from);
          out.push({ path: programPath(from.slug), content: toJson(from) });
        }
        if (!to.projects.includes(e.slug)) to.projects.push(e.slug);
        touch(to);
        out.push({ path: programPath(to.slug), content: toJson(to) });
        e.program = a.program;
      }
      touch(e);
      out.unshift({ path: projectPath(a.slug), content: toJson(e) });
      return out;
    });
    return ok({ message: LIVE, notes, url: pageUrl('ergo', a.slug), commit: r.url });
  }));

  // ---------------------------------------------------------------- theatres

  server.registerTool('list_theatres', {
    title: 'List ancient theatres',
    description: 'Lists the ancient theatres with slug and title. Reflects the site as last deployed.',
    inputSchema: { search: z.string().optional() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ search }) => {
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const q = search ? norm(search) : '';
    return ok(bundle.theatres.filter((t) => !q || norm(t.title).includes(q) || t.slug.includes(q))
      .map((t) => ({ slug: t.slug, title: t.title, url: pageUrl('theatre', t.slug) })));
  }));

  server.registerTool('get_theatre', {
    title: 'Read a theatre',
    description: 'Full current content of one ancient theatre page.',
    inputSchema: { slug: z.string() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ slug }) => ok({ ...(await readJson<Theatre>(repo.read, theatrePath(slug), 'theatre')), url: pageUrl('theatre', slug) })));

  server.registerTool('update_theatre', {
    title: 'Edit a theatre',
    description: 'Changes an ancient theatre page. Only the fields you pass change.',
    inputSchema: {
      slug: z.string(),
      title: z.string().optional(),
      at_a_glance: z.object({
        geophysical_surveys: z.boolean().optional(), expropriations: z.boolean().optional(), excavations: z.boolean().optional(),
        restoration_studies: z.boolean().optional(), restoration_works: z.boolean().optional(),
      }).optional().describe('Με μια ματιά: γεωφυσικές έρευνες, απαλλοτριώσεις, ανασκαφές, μελέτες αποκατάστασης, έργα αποκατάστασης.'),
      status_html: z.string().optional().describe('Current status, plain text'),
      next_step_html: z.string().optional().describe('Next step, plain text'),
      more_info_url: z.string().nullable().optional(),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, guard(async (a: any) => {
    const r = await repo.transact(msg(`Update theatre ${a.slug}`), author, async (read) => {
      const t = await readJson<Theatre>(read, theatrePath(a.slug), 'theatre');
      if (a.title != null) t.title = a.title.trim();
      if (a.at_a_glance) Object.assign(t.at_a_glance, a.at_a_glance);
      if (a.status_html != null) t.status_html = statusText(a.status_html);
      if (a.next_step_html != null) t.next_step_html = statusText(a.next_step_html);
      if (a.more_info_url !== undefined) t.more_info_url = a.more_info_url ? toLink(site, a.more_info_url).url : null;
      touch(t);
      return [{ path: theatrePath(a.slug), content: toJson(t) }];
    });
    return ok({ message: LIVE, url: pageUrl('theatre', a.slug), commit: r.url });
  }));

  server.registerTool('create_theatre', {
    title: 'Add an ancient theatre',
    description: 'Adds an ancient theatre page. It joins the alphabetical theatre list automatically.',
    inputSchema: {
      title: z.string().min(2).describe('e.g. "Αρχαίο θέατρο Κασσώπης"'),
      slug: z.string().regex(/^[a-z0-9-]+$/).optional(),
      at_a_glance: z.object({
        geophysical_surveys: z.boolean().optional(), expropriations: z.boolean().optional(), excavations: z.boolean().optional(),
        restoration_studies: z.boolean().optional(), restoration_works: z.boolean().optional(),
      }).optional(),
      status_html: z.string().optional().describe('Current status, plain text'),
      next_step_html: z.string().optional().describe('Next step, plain text'),
      more_info_url: z.string().optional(),
    },
    annotations: { destructiveHint: false },
  }, guard(async (a: any) => {
    let slug = a.slug || slugify(a.title, 80);
    const r = await repo.transact(msg(`Add theatre ${a.title}`), author, async (read) => {
      let s = slug, i = 2;
      while ((await read(theatrePath(s))) != null) s = `${slug}-${i++}`;
      slug = s;
      const now = new Date().toISOString().slice(0, 19);
      const id = Number(String(Date.now()).slice(-8));
      const t: Theatre = {
        id, slug, title: a.title.trim(),
        at_a_glance: { geophysical_surveys: false, expropriations: false, excavations: false, restoration_studies: false, restoration_works: false, ...(a.at_a_glance || {}) },
        status_html: statusText(a.status_html || ''), next_step_html: statusText(a.next_step_html || ''),
        more_info_url: a.more_info_url ? toLink(site, a.more_info_url).url : null,
        wp: { id, link: pageUrl('theatre', slug), date: now, modified: now },
      };
      return [{ path: theatrePath(slug), content: toJson(t) }];
    });
    return ok({ message: LIVE, slug, url: pageUrl('theatre', slug), commit: r.url });
  }));

  // ---------------------------------------------------------------- files

  server.registerTool('upload_file_from_url', {
    title: 'Add a document from a link',
    description: `Copies a PDF, image or other file from a public link (for example a diavgeia.gov.gr PDF) into the site's uploads, up to 40 MB. Returns its /wp-content/uploads/... path to use in step links, documents or the gallery. For a file on the user's computer, use get_upload_page instead.`,
    inputSchema: { url: z.string().url(), file_name: z.string().optional().describe('Name to save it under, e.g. "Πράξη-Ένταξης-Άρτα.pdf"') },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, guard(async ({ url, file_name }) => {
    const res = await (ctx.fetch ?? fetch)(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`Could not download ${url}: HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_UPLOAD) throw new Error('The file is larger than 40 MB.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_UPLOAD) throw new Error('The file is larger than 40 MB.');
    if (/text\/html/i.test(res.headers.get('content-type') || '')) {
      throw new Error('That link opens a web page, not a file. Use the direct download link of the document.');
    }
    let cd = res.headers.get('content-disposition') || '';
    // Raw UTF-8 bytes in a header arrive as Latin-1 characters: decode them back.
    if (/[\u0080-\u00ff]/.test(cd)) cd = Buffer.from(cd, 'latin1').toString('utf8');
    const fromHeader = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)"?/i.exec(cd)?.[1];
    const fromUrl = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || '');
    const name = safeFileName(file_name || (fromHeader ? decodeURIComponent(fromHeader) : '') || fromUrl || 'document.pdf');
    const path = await saveUpload(repo, name, bytes, author, msg);
    return ok({ path, url: site + path, message: 'Uploaded. Use this path in a step link, a project document or the gallery.' });
  }));

  server.registerTool('get_upload_page', {
    title: 'Upload a file from the computer',
    description: 'Returns a personal link to a page where the user can upload a PDF or image from their computer (up to 40 MB). The page shows the file\'s path, which the user then gives back to Claude to attach.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, guard(async () => ok({ upload_page: `${site}/upload/${ctx.staff.key}`, note: 'Keep this link private: it carries the user\'s connector key.' })));

  server.registerTool('list_recent_changes', {
    title: 'Recent changes',
    description: 'The latest changes to the site, who made them and when.',
    inputSchema: { limit: z.number().int().min(1).max(50).optional() },
    annotations: { readOnlyHint: true },
  }, guard(async ({ limit }) => ok(await repo.recent(limit ?? 15))));
}

/** Commits a file under /wp-content/uploads/YYYY/MM/, never overwriting an existing one. Returns its site path. */
export async function saveUpload(repo: Repo, name: string, bytes: Uint8Array, author: Author, msg: (s: string) => string): Promise<string> {
  const d = new Date();
  const dir = `/wp-content/uploads/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/`;
  const dot = name.lastIndexOf('.');
  const base = name.slice(0, dot), ext = name.slice(dot);
  let candidate = name, i = 1;
  while (await repo.exists(`public${dir}${candidate}`)) candidate = `${base}-${i++}${ext}`;
  const chosen = dir + candidate;
  await repo.transact(msg(`Upload ${candidate}`), author, async () => [{ path: `public${chosen}`, content: bytes }]);
  return chosen;
}
