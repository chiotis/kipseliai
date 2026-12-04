// The programme map on the home page. The SVG drawing comes from the original site;
// which areas are coloured, where the city markers sit and where each area links
// are built from each programme's `map` field, so staff can change them through Claude.
import type { CheerioAPI } from 'cheerio';
import type { Program } from './content';

/** Regional units drawn on the map: id in the SVG → Greek name. */
export const MAP_REGIONS: Record<string, string> = {
  kerkyras: 'Κέρκυρα', lefkadas: 'Λευκάδα', kefalinias: 'Κεφαλονιά και Ιθάκη', zakinthou: 'Ζάκυνθος',
  thesprotias: 'Θεσπρωτία', ioanninon: 'Ιωάννινα', artas: 'Άρτα', prevezis: 'Πρέβεζα',
  aitoloakarnania: 'Αιτωλοακαρνανία', achaia: 'Αχαΐα', ilia: 'Ηλεία',
  korinthia: 'Κορινθία', argolida: 'Αργολίδα', arcadia: 'Αρκαδία', messinia: 'Μεσσηνία', lakonia: 'Λακωνία',
  evrytanias: 'Ευρυτανία', fthiotidas: 'Φθιώτιδα', fokida: 'Φωκίδα', voiotia: 'Βοιωτία',
  evoias: 'Εύβοια (νότια και κεντρική)', evoiameta: 'Βόρεια Εύβοια', skyros: 'Σκύρος',
  attikis: 'Αττική', piraeus: 'Πειραιάς και νησιά Αργοσαρωνικού',
  larisas: 'Λάρισα', magnisias: 'Μαγνησία και Σποράδες', karditsas: 'Καρδίτσα', trikalon: 'Τρίκαλα',
  florinas: 'Φλώρινα', kastorias: 'Καστοριά', kozanis: 'Κοζάνη', grevenon: 'Γρεβενά',
  pellas: 'Πέλλα', imathias: 'Ημαθία', pierias: 'Πιερία', kilkis: 'Κιλκίς', thesalonikis: 'Θεσσαλονίκη',
  serron: 'Σέρρες', chalkidikis: 'Χαλκιδική',
  dramas: 'Δράμα', kavalas: 'Καβάλα και Θάσος', xanthis: 'Ξάνθη', rodopis: 'Ροδόπη', evros: 'Έβρος και Σαμοθράκη',
  lesvou: 'Λέσβος και Λήμνος', chiou: 'Χίος', samou: 'Σάμος και Ικαρία', cyclades: 'Κυκλάδες', dodekanisa: 'Δωδεκάνησα',
  chanion: 'Χανιά', rethimnis: 'Ρέθυμνο', irakleiou: 'Ηράκλειο', lasithiou: 'Λασίθι',
};

/** Areas drawn without an id in the original SVG, by their position among the map's areas. */
const UNNAMED = ['messinia', 'messinia', 'chanion']; // Μεσσηνιακές νησίδες ×2, Γαύδος

/** Converts latitude/longitude to map coordinates (fitted to the original markers; within ~10px). */
export function toMapXY(lat: number, lon: number) {
  return { x: Math.round(45.087 * lon - 864.006), y: Math.round(-63.601 * lat + 2657.628) };
}

export type MarkerKind = 'baa' | 'mixed';
export interface ProgramMap {
  regions: string[];
  marker: { x: number; y: number; kind: MarkerKind } | null;
  label?: string | null;
}

const STYLE = `
    svg polygon,
    svg polyline {
      fill: rgba(0, 0, 0, 0.5);
      stroke: rgba(255, 255, 255, 0.3);
      stroke-width: 0.5;
      transition: all 0.3s;
    }
    svg a:hover polygon,
    svg a:hover polyline {
      fill: rgba(0, 0, 0, 0.5);
    }
    /* Areas that belong to a programme */
    .map a.on polygon { fill: #5378a8; stroke: rgba(0, 0, 0, 0.6); }
    .map a.on.hl polygon { fill: #509EFF; stroke: rgba(0, 0, 0, 0.5); }
    /* An area shared by two programmes links to the smaller one, shown in orange */
    .map a.on.shared.hl polygon { fill: orange; }
    .map a.on { cursor: pointer; }
    .city-marker circle { fill: #cba04e; transition: all 0.3s; }
    .city-marker.hl circle, .city-marker:hover circle { fill: #fff; }
    .city-marker.oxevaa circle { fill: #62C969; }
    .city-marker.oxevaa.hl circle, .oxevaa:hover circle { fill: #fff; }
    .tooltip-div {
        position: absolute;
        max-width: 300px;
        text-wrap: wrap;
        background: rgba(0,0,0,0.6);
        color: #fff;
        padding: 8px 12px;
        border-radius: 8px;
        font-size: 18px;
        font-weight: bold;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.3s;
        z-index: 10;
        backdrop-filter: blur(10px);
        box-shadow: 4px 4px 20px rgba(0,0,0,0.6);
        border: 1px solid rgba(255,255,255,0.3);
    }
    .tooltip-div.visible { opacity: 1; }
    .map-container { position: relative; width: 100%; margin: 0 auto; }
`;

// Hover (or first tap on touch screens) lights up every area of the same programme and shows its name;
// hovering a programme in the list below lights it up on the map.
const SCRIPT = `
(function(){
  var svg = document.querySelector('.map'), tip = document.getElementById('tooltip');
  if (!svg || !tip) return;
  var box = svg.parentNode, current = null, touched = null;
  function light(slug, on){
    svg.querySelectorAll('a[data-program]').forEach(function(a){
      a.classList.toggle('hl', !!on && a.getAttribute('data-program') === slug);
    });
  }
  function show(a, x, y){
    var slug = a.getAttribute('data-program');
    if (slug !== current){ light(slug, true); current = slug; }
    tip.textContent = a.getAttribute('data-tooltip');
    tip.classList.add('visible');
    var r = box.getBoundingClientRect();
    tip.style.left = (x - r.left + 10) + 'px';
    tip.style.top = (y - r.top + 10) + 'px';
  }
  function hide(){ tip.classList.remove('visible'); light(null, false); current = null; }
  svg.addEventListener('mousemove', function(e){
    var a = e.target.closest('a[data-program]');
    if (a) show(a, e.clientX, e.clientY); else hide();
  });
  svg.addEventListener('mouseleave', hide);
  svg.addEventListener('click', function(e){
    var a = e.target.closest('a[data-program]');
    if (!a || !window.matchMedia('(hover: none)').matches) return;
    if (touched !== a.getAttribute('data-program')){
      e.preventDefault(); touched = a.getAttribute('data-program');
      show(a, e.clientX, e.clientY);
    }
  });
  function bindList(){ document.querySelectorAll('.e-loop-item a[href^="/program/"]').forEach(function(link){
    var slug = link.getAttribute('href').split('/')[2];
    var item = link.closest('.e-loop-item');
    item.addEventListener('mouseenter', function(){ light(slug, true); });
    item.addEventListener('mouseleave', function(){ light(null, false); });
  }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindList); else bindList();
})();
`;

export function renderMap($: CheerioAPI, programs: Program[]) {
  const svg = $('svg.map').first();
  if (!svg.length) return;
  const container = svg.closest('.elementor-shortcode');
  container.find('style').first().text(STYLE);
  container.find('script').first().text(SCRIPT);

  // Areas are <a> elements that contain shapes but no other <a>. Give the unnamed ones an id.
  const areas = svg.find('a').filter((_, a) => $(a).find('polygon, polyline').length > 0 && $(a).find('a').length === 0);
  let unnamed = 0;
  areas.each((_, a) => {
    if (!$(a).attr('id')) $(a).attr('id', `${UNNAMED[unnamed++] ?? 'area'}-${unnamed}`);
  });
  // Start from a blank map.
  svg.find('a').each((_, a) => { $(a).removeAttr('href').removeAttr('data-tooltip').removeAttr('class'); });
  svg.find('a.city-marker, a[data-marker]').remove();
  svg.contents().filter((_, n: any) => n.type === 'comment').remove();
  svg.find('a').each((_, a) => {
    if ($(a).children('circle').length) $(a).remove();
  });

  const withMap = programs.filter((p) => p.map);
  const owners = new Map<string, Program[]>();
  for (const p of withMap) for (const r of p.map!.regions) {
    if (!owners.has(r)) owners.set(r, []);
    owners.get(r)!.push(p);
  }
  const label = (p: Program) => p.map?.label || p.title;
  areas.each((_, el) => {
    const a = $(el);
    const base = (a.attr('id') || '').replace(/-\d+$/, '');
    const own = owners.get(a.attr('id')!) || owners.get(base);
    if (!own?.length) return;
    // The most specific programme (fewest areas) gets the link.
    const p = own.slice().sort((x, y) => x.map!.regions.length - y.map!.regions.length)[0];
    a.attr('href', `/program/${p.slug}/`).attr('data-tooltip', label(p)).attr('data-program', p.slug)
      .attr('class', own.length > 1 ? 'on shared' : 'on');
  });
  // Same id drawn twice (the Ionian islands are in the SVG twice): $('[id=x]') covers both.
  for (const p of withMap.filter((x) => x.map!.marker).sort((a, b) => a.slug.localeCompare(b.slug))) {
    const m = p.map!.marker!;
    svg.append(`<a class="city-marker${m.kind === 'mixed' ? ' oxevaa' : ''}" data-tooltip="${esc(label(p))}" data-program="${p.slug}" href="/program/${p.slug}/">
<circle cx="${m.x}" cy="${m.y}" r="6"></circle>
</a>\n`);
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
