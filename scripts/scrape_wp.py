#!/usr/bin/env python3
"""Scrape the public kipseli.eu WordPress site into JSON content files.

Reads the public REST API (titles, slugs, categories, media list) and the
rendered HTML of every program, έργο, theatre and page. Custom-field values
are read from the rendered Elementor markup. Stage and step states are shown
on the site by swapping Elementor elements (one element id for "done", another
for "pending"), so the maps below translate element ids to states.

Output (relative to the repository root):
  content/programs/<slug>.json
  content/projects/<slug>.json      (post type "ergo")
  content/theatres/<slug>.json
  content/pages/home.json, content/pages/glossari.json, content/pages/theatres.json
  content/taxonomies.json, content/media.json
  migration/snapshot/pages/...      raw HTML of every page, for the exact-copy front end
  public/wp-content/..., public/wp-includes/...
                                    uploads, CSS, JS and fonts under their original paths
  migration/report.md               counts and anything that could not be read
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote, urlparse

import requests
from bs4 import BeautifulSoup, NavigableString, Tag

BASE = "https://kipseli.eu"
ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
MIG = ROOT / "migration"
PUBLIC = ROOT / "public"
UA = "kipseli-migration/1.0 (site owner migration script)"
DOWNLOAD_LIMIT_MB = int(os.environ.get("DOWNLOAD_LIMIT_MB", "400"))

S = requests.Session()
S.headers["User-Agent"] = UA

problems: list[str] = []


def get(url: str, **kw) -> requests.Response:
    for attempt in range(4):
        try:
            r = S.get(url, timeout=60, **kw)
            if r.status_code >= 500:
                raise requests.HTTPError(f"{r.status_code}")
            return r
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("unreachable")


OFFLINE = "--offline" in sys.argv  # re-parse saved REST data and HTML snapshots, no network


def rest_all(path: str, fields: str | None = None) -> list[dict]:
    cache = MIG / "rest" / f"{path}.json"
    if OFFLINE:
        return json.loads(cache.read_text(encoding="utf-8"))
    out = _rest_all(path, fields)
    write_json(cache, out)
    return out


def _rest_all(path: str, fields: str | None = None) -> list[dict]:
    out, page = [], 1
    while True:
        q = f"{BASE}/wp-json/wp/v2/{path}?per_page=100&page={page}"
        if fields:
            q += f"&_fields={fields}"
        r = get(q)
        if r.status_code == 400:
            break
        data = r.json()
        out += data
        if page >= int(r.headers.get("X-WP-TotalPages", "1")):
            break
        page += 1
    return out


def wslug(wp: dict) -> str:
    return unquote(wp["slug"])


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def slug_from(url: str | None) -> str | None:
    if not url:
        return None
    parts = [p for p in urlparse(url).path.split("/") if p]
    return unquote(parts[-1]) if parts else None


def local_upload_path(url: str) -> str | None:
    p = urlparse(url)
    if p.netloc.endswith("kipseli.eu") and p.path.startswith("/wp-content/uploads/"):
        return unquote(p.path)
    return None


# ---------------------------------------------------------------- HTML helpers

KEEP_ATTRS = {"href", "src", "alt", "target", "colspan", "rowspan"}


def clean_html(el: Tag) -> str:
    """Rich text without Elementor/Word clutter: no spans, classes or styles."""
    el = BeautifulSoup(str(el), "lxml").find(el.name)
    for t in el.find_all(True):
        t.attrs = {k: v for k, v in t.attrs.items() if k in KEEP_ATTRS}
        if t.has_attr("href"):
            t["href"] = unquote(t["href"])
    for t in el.find_all(["span", "font"]):
        t.unwrap()
    html = el.decode_contents()
    html = re.sub(r"<p>(\s|&nbsp;| )*</p>", "", html)
    html = re.sub(r"[ \t]+\n", "\n", html)
    return html.strip()


def text_of(el: Tag | None) -> str:
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() if el else ""


def is_node(t: Tag) -> bool:
    c = t.get("class") or []
    return "e-con" in c or "elementor-widget" in c or any(x.startswith("e-loop-item") for x in c)


def nodes(root: Tag) -> list[dict]:
    """Flat list of Elementor containers and widgets in document order."""
    out: list[dict] = []

    def walk(el: Tag, depth: int, parent: str) -> None:
        for c in el.children:
            if not isinstance(c, Tag) or c.name in ("script", "style"):
                continue
            if not is_node(c):
                walk(c, depth, parent)
                continue
            cls = c.get("class") or []
            n: dict = {"depth": depth, "id": c.get("data-id", ""), "parent": parent}
            loop = next((x for x in cls if re.match(r"e-loop-item-\d+", x)), None)
            if loop:
                n["kind"] = "loop-item"
                n["id"] = loop
                a = c.find("a", href=True)
                n["href"] = unquote(a["href"]) if a else None
            elif "e-con" in cls:
                n["kind"] = "container"
            else:
                n["kind"] = c.get("data-widget_type", "widget")
            hidden = [x for x in cls if x.startswith("elementor-hidden-")]
            if hidden:
                n["hidden"] = hidden
            k = n["kind"]
            if k.startswith(("heading", "theme-post-title")):
                t = c.select_one(".elementor-heading-title")
                n["tag"] = t.name if t else None
                n["text"] = text_of(t)
                a = c.find("a", href=True)
                if a:
                    n["href"] = unquote(a["href"])
            elif k.startswith(("text-editor", "theme-post-content")):
                box = c.select_one(".elementor-widget-container") or c
                n["html"] = clean_html(box)
            elif k.startswith("button"):
                a = c.find("a")
                n["text"] = text_of(c.select_one(".elementor-button-text"))
                n["href"] = unquote(a["href"]) if a and a.get("href") else None
            elif k.startswith(("icon-list", "post-info")):
                n["items"] = []
                for li in c.find_all("li"):
                    svg = li.find("svg")
                    a = li.find("a", href=True)
                    n["items"].append({
                        "text": text_of(li),
                        "icon": " ".join(svg.get("class", [])) if svg else None,
                        "href": unquote(a["href"]) if a else None,
                    })
            elif k.startswith("posts"):
                n["items"] = [
                    {"text": text_of(a), "href": unquote(a["href"])}
                    for a in c.select(".elementor-post__title a[href]")
                ]
            elif k.startswith("image"):
                i = c.find("img")
                if i:
                    n["src"] = i.get("src")
                    n["alt"] = i.get("alt")
            elif k.startswith(("loop-grid", "divider", "container", "loop-item")):
                pass
            else:
                n["text"] = text_of(c)[:4000]
                links = [unquote(a["href"]) for a in c.find_all("a", href=True)]
                if links:
                    n["links"] = links
            out.append(n)
            walk(c, depth + 1, n["id"])

    walk(root, 0, "")
    return out


def main_roots(soup: BeautifulSoup) -> list[Tag]:
    return [
        t for t in soup.select("[data-elementor-type]")
        if t.get("data-elementor-type") not in ("header", "footer")
        and not t.find_parent(attrs={"data-elementor-type": True})
    ]


def el(root: Tag, eid: str) -> Tag | None:
    return root.select_one(f".elementor-element-{eid}")


def child_ids(root: Tag, eid: str) -> list[str]:
    box = el(root, eid)
    if not box:
        return []
    inner = box.select_one(":scope > .e-con-inner") or box
    return [c.get("data-id") for c in inner.find_all(True, recursive=False) if c.get("data-id")]


# ------------------------------------------------------------- state maps
# Element ids that the Elementor templates swap to show a state.

PROGRAM_STEPS = [
    # key, done container, pending container
    ("masterplan", "ca7c795", "d4bad05"),
    ("invitation", "73e76bb", "9e1cb29"),
    ("consultation", "a00771e", "35060f9"),
    ("submission", "af32390", "7970cf4"),
    ("approval", "d3ba56b", "6628ba5"),
    ("calls", "2f5eee5", "b899902"),
]
PROGRAM_STEPS_PARENT = "e69404a"

PROJECT_STAGES = [
    # key, label, done container, pending container
    ("maturation", "Ωρίμανση", "7b78720", None),
    ("inclusion", "Ένταξη", "368ff2c", "63bfc54"),
    ("tender", "Προκήρυξη / Ανάθεση", "e8a0788", "3f31b5c"),
    ("works", "Έναρξη Εργασιών / Υλοποίηση", "01ea43b", "77a0de9"),
    ("completion", "Ολοκλήρωση", "1851d87", "adbc5c9"),
]
PROJECT_STAGES_PARENT = "f2ba2fc"
PROJECT_CHECKS = [
    # key, label, check widget (yes), cross widget (no)
    ("physical_object", "Φυσικό Αντικείμενο", "34b4a8c", "126aabb"),
    ("final_beneficiary", "Τελικός Δικαιούχος", "94af056", "0d66331"),
    ("implementing_body", "Φορέας Υλοποίησης", "9364921", "5e44838"),
    ("budget", "Προϋπολογισμός", "a0b026d", "94903a8"),
    ("timeline", "Ενδεικτικό Χρονοδιάγραμμα", "293a36b", "70ec079"),
    ("study", "Μελέτη", "c7f3633", None),
]
PROJECT_IDENTITY = {
    "Χρηματοδοτικό Πρόγραμμα": "funding_programme",
    "Τελικός Δικαιούχος": "final_beneficiary",
    "Φορέας Υλοποίησης": "implementing_body",
    "Προϋπολογισμός Έργου": "budget",
    "Ενδεικτικό Χρονοδιάγραμμα": "timeline",
}

# value widgets of "Ταυτότητα του Έργου" (absent when the field is empty)
PROJECT_IDENTITY_IDS = {
    "funding_programme": "e52f664",
    "final_beneficiary": "313bd91",
    "implementing_body": "7e141f3",
    "budget": "de9c74a",
    "timeline": "4c6ccd6",
}

THEATRE_GLANCE = [
    ("geophysical_surveys", "Γεωφυσικές Έρευνες", "07910a8", "955266f", "bba19b2"),
    ("expropriations", "Απαλλοτριώσεις", "cd488bb", "16efb2b", "f0bc814"),
    ("excavations", "Ανασκαφές", "77730ab", "c384df8", "bfb1ed2"),
    ("restoration_studies", "Μελέτες Αποκατάστασης", "7001c91", "c573921", "9367f27"),
    ("restoration_works", "Εργασίες Αποκατάστασης", "d418360", "f65ddbe", "1e2dfff"),
]


def parse_budget(s: str) -> float | None:
    m = re.search(r"[\d.,]+", s or "")
    if not m:
        return None
    v = m.group(0)
    try:
        return float(v.replace(",", "")) if re.search(r"\.\d{2}$", v) else float(v.replace(".", "").replace(",", "."))
    except ValueError:
        return None


# ------------------------------------------------------------- page parsers

def parse_program(soup: BeautifulSoup, wp: dict, cats: dict) -> dict:
    root = next((r for r in main_roots(soup) if r.get("data-elementor-type") == "single-post"), soup)
    label = text_of(el(root, "bd5e41c"))
    intro = el(root, "4ecceaf")
    present = set(child_ids(root, PROGRAM_STEPS_PARENT))
    steps = []
    for i, (key, done_id, pend_id) in enumerate(PROGRAM_STEPS, 1):
        if done_id in present:
            status, box = "done", el(root, done_id)
        elif pend_id in present:
            status, box = "pending", el(root, pend_id)
        else:
            status, box = "unknown", None
            problems.append(f"program {wslug(wp)}: step {i} ({key}) has no known element ({sorted(present)})")
        title, note, links = "", None, []
        if box is not None:
            heads = [text_of(h) for h in box.select(".elementor-heading-title")]
            title = heads[0] if heads else ""
            note = heads[1] if len(heads) > 1 else None
            for a in box.select("a.elementor-button[href]"):
                href = unquote(a["href"])
                links.append({
                    "label": text_of(a.select_one(".elementor-button-text")) or None,
                    "url": href,
                    "file": local_upload_path(href),
                })
        steps.append({"n": i, "key": key, "title": title, "status": status, "note": note, "links": links})
    projects = []
    for a in root.select(".e-loop-item > a[href], .e-loop-item a.e-parent[href]"):
        s = slug_from(a["href"])
        if s and s not in projects:
            projects.append(s)
    return {
        "id": wp["id"],
        "slug": wslug(wp),
        "title": text_of(el(root, "993da3d")) or BeautifulSoup(wp["title"]["rendered"], "lxml").get_text(),
        "category": cats.get(wp["categories"][0], {}).get("slug") if wp.get("categories") else None,
        "category_label": label,
        "intro_html": clean_html(intro.select_one(".elementor-widget-container") or intro) if intro else "",
        "steps": steps,
        "projects": projects,
        "wp": {"id": wp["id"], "link": wp["link"], "date": wp["date"], "modified": wp["modified"], "categories": wp.get("categories", [])},
    }


def heading_pairs(box: Tag) -> list[tuple[str, str]]:
    heads = [h for h in box.select(".elementor-widget-heading")]
    out, i = [], 0
    while i < len(heads):
        label = text_of(heads[i].select_one(".elementor-heading-title")).rstrip(":").strip()
        if label in PROJECT_IDENTITY and i + 1 < len(heads):
            out.append((label, text_of(heads[i + 1].select_one(".elementor-heading-title"))))
            i += 2
        else:
            i += 1
    return out


def parse_project(soup: BeautifulSoup, wp: dict, money: dict) -> dict:
    root = next((r for r in main_roots(soup) if r.get("data-elementor-type") == "single-post"), soup)
    program_link = root.select_one(".elementor-post__title a[href]")
    present = set(child_ids(root, PROJECT_STAGES_PARENT))
    stages = {}
    for key, label, done_id, pend_id in PROJECT_STAGES:
        if done_id in present:
            stages[key] = True
        elif pend_id and pend_id in present:
            stages[key] = False
        else:
            stages[key] = None
            problems.append(f"project {wslug(wp)}: stage {key} has no known element ({sorted(present)})")
    checks = {}
    for key, label, yes_id, no_id in PROJECT_CHECKS:
        if el(root, yes_id) is not None:
            checks[key] = True
        elif no_id and el(root, no_id) is not None:
            checks[key] = False
        else:
            checks[key] = None if no_id else False
    known_ids = {x for _, _, a, b in PROJECT_CHECKS for x in (a, b) if x}
    for w in root.select(".elementor-element-f8eee9d .elementor-widget-icon-list"):
        if w.get("data-id") not in known_ids:
            problems.append(f"project {wslug(wp)}: unknown checklist item {w.get('data-id')} '{text_of(w)}'")
    docs = []
    for a in root.select(".elementor-element-ed7af6a a.elementor-button"):
        href = unquote(a["href"]) if a.get("href") else None
        docs.append({"label": text_of(a.select_one(".elementor-button-text")), "url": href, "file": local_upload_path(href) if href else None})
    identity = {}
    for key, eid in PROJECT_IDENTITY_IDS.items():
        identity[key] = text_of(el(root, eid).select_one(".elementor-heading-title")) if el(root, eid) else ""
    status = el(root, "d41f5ed")
    nxt = el(root, "191facd")
    gallery = []
    for img in root.select(".elementor-widget-image-carousel img"):
        a = img.find_parent("a", href=True)
        gallery.append({
            "src": unquote(img.get("src") or ""),
            "full": unquote(a["href"]) if a else None,
            "alt": img.get("alt") or "",
        })
    phys = el(root, "cc2a7c5")
    purpose = el(root, "af7ae75")
    return {
        "id": wp["id"],
        "slug": wslug(wp),
        "title": text_of(el(root, "a9886dd")) or BeautifulSoup(wp["title"]["rendered"], "lxml").get_text(),
        "program": slug_from(program_link["href"]) if program_link else None,
        "funding_programme_terms": [money[m]["name"] for m in wp.get("money", []) if m in money],
        "stages": stages,
        "maturation_checks": checks,
        "documents": docs,
        "gallery": gallery,
        "identity": {**identity, "budget_eur": parse_budget(identity["budget"])},
        "physical_object_html": clean_html(phys.select_one(".elementor-widget-container") or phys) if phys else "",
        "purpose_html": clean_html(purpose.select_one(".elementor-widget-container") or purpose) if purpose else "",
        "status_html": clean_html(status.select_one(".elementor-widget-container") or status) if status else "",
        "next_step_html": clean_html(nxt.select_one(".elementor-widget-container") or nxt) if nxt else "",
        "wp": {"id": wp["id"], "link": wp["link"], "date": wp["date"], "modified": wp["modified"], "categories": wp.get("categories", []), "money": wp.get("money", [])},
    }


def parse_theatre(soup: BeautifulSoup, wp: dict) -> dict:
    root = next((r for r in main_roots(soup) if r.get("data-elementor-type") == "single-post"), soup)
    glance = {}
    for key, label, cell, yes_id, no_id in THEATRE_GLANCE:
        if el(root, yes_id) is not None:
            glance[key] = True
        elif el(root, no_id) is not None:
            glance[key] = False
        else:
            glance[key] = None
            problems.append(f"theatre {wslug(wp)}: glance cell {key} has no known element")
    status = el(root, "f1ec8bc")
    nxt = el(root, "787d70a")
    more = el(root, "1b953be")
    more_a = more.find("a") if more else None
    return {
        "id": wp["id"],
        "slug": wslug(wp),
        "title": BeautifulSoup(wp["title"]["rendered"], "lxml").get_text(),
        "at_a_glance": glance,
        "status_html": clean_html(status.select_one(".elementor-widget-container") or status) if status else "",
        "next_step_html": clean_html(nxt.select_one(".elementor-widget-container") or nxt) if nxt else "",
        "more_info_url": unquote(more_a["href"]) if more_a and more_a.get("href") else None,
        "wp": {"id": wp["id"], "link": wp["link"], "date": wp["date"], "modified": wp["modified"]},
    }


def parse_glossary(soup: BeautifulSoup) -> list[dict]:
    root = next(iter(main_roots(soup)), soup)
    out, cur = [], None
    for n in nodes(root):
        if n["kind"].startswith("heading") and n.get("tag") == "h2":
            cur = {"title": n["text"], "html": ""}
            out.append(cur)
        elif cur is not None and n["kind"].startswith("text-editor"):
            cur["html"] += n["html"]
        elif cur is not None and n["kind"].startswith("button") and n.get("href"):
            cur.setdefault("links", []).append({"label": n["text"], "url": n["href"]})
    return out


# ------------------------------------------------------------------- main

def snapshot_path(url: str) -> Path:
    p = urlparse(url).path.strip("/") or "index"
    return MIG / "snapshot" / "pages" / unquote(p) / "index.html"


def snapshot(url: str, html: str) -> None:
    dest = snapshot_path(url)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(html, encoding="utf-8")


ASSET_RE = re.compile(r"""(?:href|src)=['"](https://kipseli\.eu/(?:wp-content|wp-includes)/[^'"\s]+)['"]""")
SRCSET_RE = re.compile(r"""srcset=['"]([^'"]+)['"]""")
CSS_URL_RE = re.compile(r"""url\(\s*['"]?([^'")]+)['"]?\s*\)""")


def asset_dest(url: str) -> Path:
    return PUBLIC / unquote(urlparse(url).path).lstrip("/")


# Files Elementor loads on demand from JavaScript, so they never appear in the HTML.
EXTRA_ASSETS = [
    f"{BASE}/wp-content/plugins/elementor/assets/js/chunks/{n}.min.js"
    for n in ("background-slideshow", "background-video", "text-editor", "image-carousel",
              "lightbox-lightbox", "accordion", "counter", "video", "toggle", "tabs")
] + [
    f"{BASE}/wp-content/plugins/elementor/assets/lib/swiper/v8/swiper.min.js",
    f"{BASE}/wp-content/plugins/elementor/assets/lib/dialog/dialog.min.js",
    f"{BASE}/wp-content/plugins/elementor/assets/lib/share-link/share-link.min.js",
    f"{BASE}/wp-content/plugins/elementor/assets/css/conditionals/dialog.min.css",
    f"{BASE}/wp-content/plugins/elementor/assets/css/conditionals/lightbox.min.css",
]


def fetch_assets(pages) -> None:
    todo: set[str] = set(EXTRA_ASSETS)
    for h in pages:
        todo |= {m.group(1) for m in ASSET_RE.finditer(h)}
        for m in SRCSET_RE.finditer(h):
            todo |= {part.strip().split(" ")[0] for part in m.group(1).split(",") if part.strip().startswith(BASE)}
    seen: set[str] = set()
    while todo:
        u = todo.pop().split("?")[0].split("#")[0]
        if u in seen or not u.startswith(BASE):
            continue
        seen.add(u)
        dest = asset_dest(u)
        if dest.exists() and not u.endswith(".css"):
            continue
        r = get(u.replace(" ", "%20"))
        if r.status_code != 200:
            problems.append(f"asset {u}: HTTP {r.status_code}")
            continue
        body = r.content
        if u.endswith(".css"):
            text = r.text
            for m in CSS_URL_RE.finditer(text):
                ref = m.group(1)
                if ref.startswith("data:"):
                    continue
                full = requests.compat.urljoin(u, ref)
                if full.startswith(BASE):
                    todo.add(full)
            body = text.replace(BASE + "/", "/").encode("utf-8")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)


def fetch_pages(urls: list[str]) -> dict[str, str]:
    def one(u: str) -> tuple[str, str]:
        r = get(u)
        if r.status_code != 200:
            problems.append(f"{u}: HTTP {r.status_code}")
        return u, r.text
    with ThreadPoolExecutor(4) as ex:
        return dict(ex.map(one, urls))


def main() -> int:
    print("REST…", flush=True)
    fields = "id,slug,link,title,date,modified,status,categories,tags,money,menu_order,parent,featured_media"
    programs = rest_all("program", fields)
    ergo = rest_all("ergo", fields)
    theatres = rest_all("theatre", fields)
    pages = rest_all("pages", "id,slug,link,title,date,modified")
    cats = {c["id"]: c for c in rest_all("categories", "id,slug,name,count,parent")}
    money = {m["id"]: m for m in rest_all("money", "id,slug,name,count,parent,description")}
    media = rest_all("media", "id,slug,source_url,mime_type,media_details,date,title,post")
    write_json(CONTENT / "taxonomies.json", {"categories": list(cats.values()), "money": list(money.values())})

    urls = [p["link"] for p in programs + ergo + theatres + pages] + [f"{BASE}/theatre/"]
    print(f"HTML for {len(urls)} pages…", flush=True)
    if OFFLINE:
        html = {u: snapshot_path(u).read_text(encoding="utf-8") for u in urls}
    else:
        html = fetch_pages(urls)
        for u, h in html.items():
            snapshot(u, h)
        # CSS, JS, fonts and images referenced by the pages, under their original paths
        fetch_assets(html.values())

    print("Parsing…", flush=True)
    for d in ("programs", "projects", "theatres", "pages"):
        for f in (CONTENT / d).glob("*.json"):
            f.unlink()
    prog_out = {}
    for p in programs:
        prog_out[wslug(p)] = parse_program(BeautifulSoup(html[p["link"]], "lxml"), p, cats)
    proj_out = {}
    for e in ergo:
        proj_out[wslug(e)] = parse_project(BeautifulSoup(html[e["link"]], "lxml"), e, money)
    th_out = {}
    for t in theatres:
        th_out[wslug(t)] = parse_theatre(BeautifulSoup(html[t["link"]], "lxml"), t)

    # home page: program order and the full widget list (chart, hero)
    home_url = f"{BASE}/"
    home_soup = BeautifulSoup(html[home_url], "lxml")
    order = []
    for it in home_soup.select(".e-loop-item"):
        a = it.select_one("a[href*='/program/']")
        s = slug_from(a["href"]) if a else None
        if s and s not in order:
            order.append(s)
    for i, s in enumerate(order):
        if s in prog_out:
            prog_out[s]["home_order"] = i + 1
    for s, p in prog_out.items():
        p.setdefault("home_order", None)
        for ps in p["projects"]:
            if ps in proj_out and proj_out[ps]["program"] not in (None, s):
                problems.append(f"project {ps}: listed under {s} but its page links to {proj_out[ps]['program']}")
    home_nodes = [n for r in main_roots(home_soup) for n in nodes(r)]
    write_json(CONTENT / "pages" / "home.json", {"program_order": order, "nodes": home_nodes})

    gl_url = next((p["link"] for p in pages if p["slug"] == "glossari"), None)
    if gl_url:
        write_json(CONTENT / "pages" / "glossari.json", {"title": "Γλωσσάρι", "entries": parse_glossary(BeautifulSoup(html[gl_url], "lxml"))})
    th_soup = BeautifulSoup(html[f"{BASE}/theatre/"], "lxml")
    write_json(CONTENT / "pages" / "theatres.json", {"nodes": [n for r in main_roots(th_soup) for n in nodes(r)]})

    for s, p in prog_out.items():
        write_json(CONTENT / "programs" / f"{s}.json", p)
    for s, p in proj_out.items():
        write_json(CONTENT / "projects" / f"{s}.json", p)
    for s, t in th_out.items():
        write_json(CONTENT / "theatres" / f"{s}.json", t)

    # media library and files linked from content
    linked = set()
    for p in prog_out.values():
        for st in p["steps"]:
            linked |= {l["url"] for l in st["links"] if l["file"]}
    for p in proj_out.values():
        linked |= {d["url"] for d in p["documents"] if d["file"]}
    media_rows = [{
        "id": m["id"], "url": unquote(m["source_url"]), "path": local_upload_path(m["source_url"]),
        "mime": m["mime_type"], "bytes": (m.get("media_details") or {}).get("filesize"),
        "title": BeautifulSoup(m["title"]["rendered"], "lxml").get_text(), "attached_to": m.get("post"), "date": m["date"],
    } for m in media]
    known = {r["url"] for r in media_rows}
    for u in sorted(linked - known):
        media_rows.append({"id": None, "url": u, "path": local_upload_path(u), "mime": None, "bytes": None, "title": None, "attached_to": None, "date": None})
    total = 0
    for row in media_rows:
        if not row["path"]:
            continue
        dest = PUBLIC / row["path"].lstrip("/")
        if dest.exists():
            total += dest.stat().st_size
            continue
        if OFFLINE:
            continue
        if total > DOWNLOAD_LIMIT_MB * 1024 * 1024:
            problems.append(f"download limit reached; skipped {row['url']}")
            continue
        r = get(row["url"].replace(" ", "%20"))
        if r.status_code != 200:
            problems.append(f"file {row['url']}: HTTP {r.status_code}")
            row["missing"] = True
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(r.content)
        row["bytes"] = len(r.content)
        total += len(r.content)
    write_json(CONTENT / "media.json", media_rows)

    # report
    def count(d, f):
        return sum(1 for x in d.values() if f(x))
    lines = [
        "# Migration report",
        "",
        f"Scraped {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())} from {BASE}.",
        "",
        "| Type | WordPress (REST) | Written |",
        "| --- | --- | --- |",
        f"| Programs | {len(programs)} | {len(prog_out)} |",
        f"| Projects (ergo) | {len(ergo)} | {len(proj_out)} |",
        f"| Theatres | {len(theatres)} | {len(th_out)} |",
        f"| Media library files | {len(media)} | {sum(1 for r in media_rows if r['id'] and not r.get('missing'))} |",
        f"| Extra linked files | | {len(linked - known)} |",
        "",
        f"Files downloaded: {total / 1024 / 1024:.1f} MB.",
        "",
        "## States",
        "",
        f"- Program steps done: {sum(1 for p in prog_out.values() for s in p['steps'] if s['status']=='done')} of {sum(len(p['steps']) for p in prog_out.values())}",
        f"- Programs on the home page: {len(order)}; not on it: {', '.join(s for s, p in prog_out.items() if not p['home_order']) or 'none'}",
        f"- Projects with no program link: {', '.join(s for s, p in proj_out.items() if not p['program']) or 'none'}",
        f"- Projects not listed on any program page: {', '.join(sorted(set(proj_out) - {x for p in prog_out.values() for x in p['projects']})) or 'none'}",
        f"- Project stages done: " + ", ".join(f"{k} {count(proj_out, lambda x, k=k: x['stages'][k])}" for k, *_ in PROJECT_STAGES),
        f"- Theatres with any 'at a glance' item done: {count(th_out, lambda x: any(x['at_a_glance'].values()))}",
        "",
        "## Problems",
        "",
        *([f"- {p}" for p in problems] or ["- none"]),
        "",
    ]
    (MIG / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
