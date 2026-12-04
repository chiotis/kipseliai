// Renders exact copies of the original Elementor pages from the JSON content.
//
// Each template in src/templates is the union of every scraped page of one type
// (see scripts/extract_templates.py): it holds every element that any page
// showed. Here we remove the elements that do not apply to an item and fill the
// rest with its data. Element ids (data-id) are Elementor's own.
import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import type { CheerioAPI, Cheerio } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { content, type Program, type Project, type Theatre } from './content';
import { renderMap } from './map';

export const SITE = (process.env.SITE_URL || 'https://kipseli.eu').replace(/\/$/, '');
const TPL = path.join(process.cwd(), 'src', 'templates');
const tplCache = new Map<string, string>();
function template(name: string): string {
  if (!tplCache.has(name)) tplCache.set(name, fs.readFileSync(path.join(TPL, name), 'utf8'));
  return tplCache.get(name)!;
}

type Scope = Cheerio<AnyNode>;
const byId = (s: Scope, id: string) => s.find(`[data-id="${id}"]`).first();
const keep = (s: Scope, id: string, cond: boolean) => { if (!cond) byId(s, id).remove(); };
const either = (s: Scope, yes: string, no: string | null, cond: boolean | null) => {
  // cond null (unknown) keeps the "no" variant when there is one
  if (cond) { if (no) byId(s, no).remove(); }
  else { byId(s, yes).remove(); }
};
const setText = (s: Scope, id: string, text: string) => byId(s, id).find('.elementor-heading-title').first().text(text);
const setHtml = (s: Scope, id: string, html: string) => byId(s, id).find('.elementor-widget-container').first().html(html);
const setHref = (s: Scope, id: string, href: string | null) => {
  const a = byId(s, id).find('a').first();
  if (href) a.attr('href', localUrl(href)); else a.removeAttr('href');
};

/** Links to the site itself become site-relative, so the copy works on any domain. */
export function localUrl(u: string): string {
  return u.replace(/^https?:\/\/(www\.)?kipseli\.eu(?=\/)/, '');
}
const url = (kind: string, slug: string) => `/${kind}/${slug}/`;

function fillHead($: CheerioAPI, title: string, pathName: string) {
  const old = $('title').first().text();
  const suffix = (old.match(/ [-–] Κυψέλη.*$/) || [' - Κυψέλη'])[0];
  const full = title + suffix;
  $('title').first().text(full);
  for (const sel of ['meta[name="dc.title"]', 'meta[property="og:title"]', 'meta[name="twitter:title"]']) $(sel).attr('content', full);
  for (const sel of ['meta[name="dc.relation"]', 'meta[property="og:url"]']) $(sel).attr('content', SITE + pathName);
  $('link[rel="canonical"]').attr('href', SITE + pathName);
}

const doc = (name: string) => cheerio.load(template(name), { decodeEntities: false } as any);
const out = ($: CheerioAPI) => '<!DOCTYPE html>\n' + $.html().replace(/^<!DOCTYPE html>\s*/i, '');

function fillLoop($: CheerioAPI, loopWidget: Scope, cards: string[]) {
  if (!cards.length) {
    loopWidget.find('.elementor-widget-container').first().html('\n<div class="e-loop-nothing-found-message">\n</div>\n');
    return;
  }
  const box = loopWidget.find('.elementor-loop-container').first();
  const style = box.children('style').toArray().map((e) => $.html(e)).join('');
  box.html(style + cards.join('\n'));
}

// ------------------------------------------------------------------ program

const STEP_VARIANTS: Record<string, [string, string]> = {
  masterplan: ['ca7c795', 'd4bad05'], invitation: ['73e76bb', '9e1cb29'], consultation: ['a00771e', '35060f9'],
  submission: ['af32390', '7970cf4'], approval: ['d3ba56b', '6628ba5'], calls: ['2f5eee5', 'b899902'],
};
const STEP_SLOTS: Record<string, string[]> = {
  masterplan: ['0271757', '00681f5'], invitation: ['af74e13'], consultation: ['5d43637'], submission: ['18dd4ef'], approval: ['6613673'], calls: [],
};

export function renderProgram(p: Program): string {
  const $ = doc('program.html');
  const root = $('[data-elementor-type="single-post"]').first();
  fillHead($, p.title, url('program', p.slug));
  setText(root, 'bd5e41c', p.category_label);
  setText(root, '993da3d', p.title);
  if (p.intro_html.trim()) setHtml(root, '4ecceaf', p.intro_html); else byId(root, '4ecceaf').remove();
  for (const step of p.steps) {
    const [done, pending] = STEP_VARIANTS[step.key];
    const isDone = step.status === 'done';
    byId(root, isDone ? pending : done).remove();
    const box = byId(root, isDone ? done : pending);
    if (step.title) box.find('.elementor-heading-title').first().text(step.title);
    if (step.note) box.find('.elementor-heading-title').eq(1).text(step.note);
    STEP_SLOTS[step.key].forEach((slot, i) => {
      const link = isDone ? step.links[i] : undefined;
      if (link?.url) setHref(box, slot, link.url); else byId(box, slot).remove();
    });
  }
  const { projects } = content();
  const cards = p.projects
    .map((s) => projects.find((x) => x.slug === s))
    .filter((x): x is Project => !!x)
    .map(programCard);
  fillLoop($, byId(root, '74dc99a'), cards);
  return out($);
}

function programCard(e: Project): string {
  const $ = cheerio.load(template('program-card.html'), { decodeEntities: false } as any, false);
  const card = $.root().children().first();
  card.attr('class', (card.attr('class') || '').replace(/e-loop-item-\d+/, `e-loop-item-${e.id}`).replace(/\bpost-\d+/, `post-${e.id}`));
  const s = $.root();
  s.find('a.e-parent').first().attr('href', url('ergo', e.slug));
  setText(s, 'b2cfd89', e.title);
  const info = byId(s, '09081cc');
  if (e.funding_programme_terms.length) {
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    info.find('.elementor-post-info__terms-list').first().html(
      e.funding_programme_terms.map((t) => `<span class="elementor-post-info__terms-list-item">${esc(t)}</span>`).join(', ') + ' ');
  } else info.remove();
  const st = e.stages, ck = e.maturation_checks;
  either(s, 'baf524a', '978ccf7', st.inclusion);
  either(s, '3199ec2', '04c27cf', st.tender);
  either(s, 'a5620f5', '7ce7634', st.works);
  either(s, 'bb1946f', '883fb91', st.completion);
  keep(s, '5765f2d', !st.inclusion);
  keep(s, 'b592292', ck.physical_object !== false);
  either(s, 'a9d40f8', '0af936f', ck.final_beneficiary);
  either(s, '1675e56', '632744f', ck.implementing_body);
  either(s, '7796ee0', '55d53e8', ck.budget);
  either(s, 'e769a18', '7b4e579', ck.timeline);
  keep(s, '9a29c60', !!ck.study);
  return $.html();
}

// ------------------------------------------------------------------ project (ergo)

const euro = (n: number) => '€' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function renderProject(e: Project): string {
  const $ = doc('project.html');
  const root = $('[data-elementor-type="single-post"]').first();
  fillHead($, e.title, url('ergo', e.slug));
  const prog = e.program ? content().programs.find((p) => p.slug === e.program) : undefined;
  if (prog) {
    const a = byId(root, 'ef698df').find('.elementor-post__title a').first();
    a.attr('href', url('program', prog.slug)).text(`\n\t\t\t\t${prog.title}\t\t\t`);
    byId(root, 'ef698df').find('article').first().find('*').addBack().each((_, n: any) => {
      const c = $(n).attr('class'); if (c) $(n).attr('class', c.replace(/\bpost-\d+/, `post-${prog.id}`));
    });
  } else byId(root, 'ef698df').remove();
  setText(root, 'a9886dd', e.title);
  const st = e.stages, ck = e.maturation_checks;
  either(root, '368ff2c', '63bfc54', st.inclusion);
  either(root, 'e8a0788', '3f31b5c', st.tender);
  either(root, '01ea43b', '77a0de9', st.works);
  either(root, '1851d87', 'adbc5c9', st.completion);
  keep(root, 'f8eee9d', !st.inclusion);
  either(root, '34b4a8c', '126aabb', ck.physical_object);
  either(root, '94af056', '0d66331', ck.final_beneficiary);
  either(root, '9364921', '5e44838', ck.implementing_body);
  either(root, 'a0b026d', '94903a8', ck.budget);
  either(root, '293a36b', '70ec079', ck.timeline);
  keep(root, 'c7f3633', !!ck.study);
  // documents: one button per known label
  const docs: Record<string, string> = { 'Πρόσκληση Υποβολής Προτάσεων': 'e2acc57', 'Πράξη Ένταξης': 'c920a2f' };
  for (const [label, id] of Object.entries(docs)) {
    const d = e.documents.find((x) => x.label === label);
    if (d?.url) setHref(root, id, d.url); else byId(root, id).remove();
  }
  // photo gallery
  const car = byId(root, 'b1e76e7');
  if (e.gallery.length) {
    const wrap = car.find('.swiper-wrapper').first();
    const proto = wrap.children('.swiper-slide').first().clone();
    wrap.empty();
    e.gallery.forEach((g, i) => {
      const sl = proto.clone();
      sl.attr('aria-label', `${i + 1} of ${e.gallery.length}`);
      const full = localUrl(g.full || g.src);
      const settings = Buffer.from(JSON.stringify({ url: SITE + full, slideshow: 'b1e76e7' })).toString('base64');
      sl.find('a').attr('href', full).attr('data-e-action-hash', `#elementor-action%3Aaction%3Dlightbox%26settings%3D${settings}`);
      sl.find('img').attr('src', localUrl(g.src)).attr('alt', g.alt);
      wrap.append(sl);
    });
  } else car.remove();
  // identity
  const id = e.identity;
  if (e.physical_object_html.trim()) setHtml(root, 'cc2a7c5', e.physical_object_html); else byId(root, 'cc2a7c5').remove();
  if (id.funding_programme) setText(root, 'e52f664', id.funding_programme); else byId(root, 'e52f664').remove();
  if (id.final_beneficiary) setText(root, '313bd91', id.final_beneficiary); else byId(root, '313bd91').remove();
  if (id.implementing_body) setText(root, '7e141f3', id.implementing_body); else byId(root, '7e141f3').remove();
  setText(root, 'de9c74a', id.budget_eur != null ? euro(id.budget_eur) : (id.budget || euro(0)));
  if (id.timeline) setText(root, '4c6ccd6', id.timeline); else byId(root, '4c6ccd6').remove();
  if (e.purpose_html.trim()) setHtml(root, 'af7ae75', e.purpose_html); else byId(root, 'af7ae75').remove();
  // "Το Στίγμα" and "Το Επόμενο Βήμα"
  const status = (e.status_html || '').trim(), next = (e.next_step_html || '').trim();
  if (status) setHtml(root, 'd41f5ed', status); else byId(root, 'b3d9d1c').remove();
  if (next) setHtml(root, '191facd', next); else byId(root, 'e39c772').remove();
  keep(root, '251947f', !!(status && next));
  return out($);
}

// ------------------------------------------------------------------ theatres

const GLANCE: Record<string, [string, string]> = {
  geophysical_surveys: ['955266f', 'bba19b2'], expropriations: ['16efb2b', 'f0bc814'], excavations: ['c384df8', 'bfb1ed2'],
  restoration_studies: ['c573921', '9367f27'], restoration_works: ['f65ddbe', '1e2dfff'],
};

export function renderTheatre(t: Theatre): string {
  const $ = doc('theatre.html');
  const root = $('[data-elementor-type="single-post"]').first();
  fillHead($, t.title, url('theatre', t.slug));
  root.find('[data-id="6f3df54"] .elementor-heading-title').first().text(t.title);
  for (const [k, [yes, no]] of Object.entries(GLANCE)) either(root, yes, no, (t.at_a_glance as any)[k]);
  if (t.status_html.trim()) setHtml(root, 'f1ec8bc', t.status_html); else byId(root, 'bdb5acb').remove();
  if (t.next_step_html.trim()) setHtml(root, '787d70a', t.next_step_html);
  else for (const i of ['f8f1092', '8d63b55', '383b0b3', '787d70a', 'b4c8029']) byId(root, i).remove();
  setHref(root, '1b953be', t.more_info_url);
  return out($);
}

const ROW_GLANCE: Record<string, [string, string]> = {
  geophysical_surveys: ['a7127ab', 'f718d90'], expropriations: ['73a4670', '3c0bc3a'], excavations: ['63c227e', '8661d8a'],
  restoration_studies: ['588e3ac', 'fd5b06f'], restoration_works: ['c9cb0e0', '4e29f74'],
};
const collate = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const THEATRES_PER_PAGE = 20;
export function sortedTheatres(): Theatre[] {
  return [...content().theatres].sort((a, b) => (collate(a.title) < collate(b.title) ? -1 : collate(a.title) > collate(b.title) ? 1 : 0));
}

export function renderTheatres(page: number): string {
  const $ = doc('theatres.html');
  const all = sortedTheatres();
  const rows = all.slice((page - 1) * THEATRES_PER_PAGE, page * THEATRES_PER_PAGE).map((t) => {
    const r = cheerio.load(template('theatres-row.html'), { decodeEntities: false } as any, false);
    const s = r.root();
    const item = s.children().first();
    item.attr('class', (item.attr('class') || '').replace(/e-loop-item-\d+/, `e-loop-item-${t.id}`).replace(/\bpost-\d+/, `post-${t.id}`));
    s.find('[data-id="475f25b"]').first().attr('href', url('theatre', t.slug));
    setText(s, '5aaa2ed', t.title);
    for (const [k, [yes, no]] of Object.entries(ROW_GLANCE)) either(s, yes, no, (t.at_a_glance as any)[k]);
    return r.html();
  });
  fillLoop($, $('[data-id="10b833c"]').first(), rows);
  if (page > 1) fillHead($, `Θέατρα – Σελίδα ${page}`, `/theatre/page/${page}/`);
  return out($);
}

// ------------------------------------------------------------------ home and static pages

const HOME_STEPS: Record<string, [string, string | null]> = {
  masterplan: ['7661d244', null], invitation: ['e5f152d', null], consultation: ['4c3a1b6d', null],
  submission: ['222a1450', null], approval: ['737392b4', null], calls: ['77db9475', '64ba1e4'],
};

function homeCard(p: Program): string {
  const $ = cheerio.load(template('home-card.html'), { decodeEntities: false } as any, false);
  const card = $.root().children().first();
  card.attr('class', (card.attr('class') || '')
    .replace(/e-loop-item-\d+/, `e-loop-item-${p.id}`).replace(/\bpost-\d+/, `post-${p.id}`)
    .replace(/\bcategory-[\w-]+/g, '').replace(/\btag-[\w%-]+/g, '').replace(/\s+/g, ' ').trim() + (p.category ? ` category-${p.category}` : ''));
  const s = $.root();
  setText(s, '4b3103b9', p.title);
  setHref(s, '4d783c5c', url('program', p.slug));
  const pendingProto = byId(s, '64ba1e4').clone();
  for (const step of p.steps) {
    const [done, pending] = HOME_STEPS[step.key];
    if (step.status === 'done') { if (pending) byId(s, pending).remove(); continue; }
    if (pending) { byId(s, done).remove(); continue; }
    // the site never showed these steps as pending on the home page: reuse the pending look of step 6
    const ph = pendingProto.clone();
    ph.find('.elementor-heading-title').first().text(byId(s, done).find('.elementor-heading-title').first().text());
    byId(s, done).replaceWith(ph);
  }
  return $.html();
}

export function renderHome(): string {
  const $ = doc('home.html');
  const progs = content().programs.filter((p) => p.home_order != null).sort((a, b) => a.home_order! - b.home_order!);
  fillLoop($, $('[data-id="d388ba2"]').first(), progs.map(homeCard));
  // The category filter used WordPress AJAX; on the static site it filters the cards in the page.
  renderMap($, content().programs);
  const filter = $('[data-id="ba5e480"]').first();
  filter.attr('data-widget_type', 'taxonomy-filter.static');
  $('body').append(`<script>${FILTER_JS}</script>`);
  return out($);
}

const FILTER_JS = `(()=>{const w=document.querySelector('[data-id="ba5e480"]');if(!w)return;const bs=[...w.querySelectorAll('button')];const cards=[...document.querySelectorAll('[data-id="d388ba2"] .e-loop-item')];
bs.forEach(b=>b.addEventListener('click',e=>{e.preventDefault();bs.forEach(x=>x.setAttribute('aria-pressed',x===b?'true':'false'));const f=b.getAttribute('data-filter');cards.forEach(c=>{c.style.display=(!f||f==='__all'||c.classList.contains('category-'+f))?'':'none';});}));})();`;

export function renderStatic(name: string): string {
  const $ = doc(name);
  return out($);
}
