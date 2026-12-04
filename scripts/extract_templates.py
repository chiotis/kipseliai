#!/usr/bin/env python3
"""Build page templates for the exact-copy site from the scraped HTML snapshots.

Elementor shows or hides parts of a page depending on each item's data (a step
that is done, a field that is empty, …). No single page contains every part, so
for each page type we merge ("union") the markup of all scraped pages of that
type into one template that contains every element any page showed. The build
(src/lib/render.ts) then removes and fills elements per item.

Repeated items (cards in loop grids, rows of the theatres table) are merged into
separate item templates and their containers are emptied in the page template.

Output: src/templates/*.html
"""
from __future__ import annotations

import copy
import glob
import re
from pathlib import Path

from bs4 import BeautifulSoup, Tag

ROOT = Path(__file__).resolve().parent.parent
SNAP = ROOT / "migration" / "snapshot" / "pages"
OUT = ROOT / "src" / "templates"
BASE = "https://kipseli.eu"


def load(path: Path) -> BeautifulSoup:
    return BeautifulSoup(path.read_text(encoding="utf-8"), "lxml")


def has_id(t) -> bool:
    return isinstance(t, Tag) and bool(t.get("data-id"))


def id_children(el: Tag) -> list[Tag]:
    """Id-bearing descendants whose nearest id-bearing ancestor is el."""
    out = []
    for c in el.children:
        if not isinstance(c, Tag):
            continue
        if has_id(c) or "e-loop-item" in (c.get("class") or []):
            out.append(c)
        else:
            out += id_children(c)
    return out


def key(t: Tag) -> str:
    return t.get("data-id") or "loop"


def union(a: Tag, b: Tag) -> None:
    """Merge b into a (both the same element). a is changed in place."""
    ka = id_children(a)
    kb = id_children(b)
    amap = {key(c): c for c in ka}
    prev_in_a = None
    for i, cb in enumerate(kb):
        k = key(cb)
        if k in amap:
            union(amap[k], cb)
            prev_in_a = amap[k]
            continue
        new = copy.copy(cb)
        if prev_in_a is not None:
            prev_in_a.insert_after(new)
        else:
            nxt = next((amap[key(x)] for x in kb[i + 1:] if key(x) in amap), None)
            if nxt is not None:
                nxt.insert_before(new)
            else:
                slot = a.select_one(":scope > .e-con-inner") or a
                slot.append(new)
        amap[k] = new
        prev_in_a = new


def union_all(elements: list[Tag]) -> Tag:
    base = copy.copy(max(elements, key=lambda e: len(e.find_all(attrs={"data-id": True}))))
    for e in elements:
        union(base, e)
    return base


def absolutize(html: str) -> str:
    """Site-relative URLs, so the copy works on any domain."""
    html = html.replace(BASE + "/", "/").replace(BASE.replace("/", "\\/") + "\\/", "\\/")
    return html


def strip_head(soup: BeautifulSoup) -> None:
    """Drop WordPress-only head tags that point at things the static site does not have."""
    for t in soup.head.find_all("link"):
        rel = " ".join(t.get("rel") or [])
        href = t.get("href") or ""
        if rel in ("profile", "EditURI", "shortlink", "https://api.w.org/", "dns-prefetch") or "wp-json" in href or "/feed/" in href or "xmlrpc" in href:
            t.decompose()
    for t in soup.find_all("script"):
        if t.get("id") == "wp-emoji-settings" or "wp-emoji" in (t.string or "") or "wpemoji" in (t.string or ""):
            t.decompose()
    for t in soup.find_all("meta", attrs={"name": "generator"}):
        t.decompose()


def write(name: str, el) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(absolutize(str(el)) + "\n", encoding="utf-8")
    print("wrote", name)


def pages(kind: str) -> list[BeautifulSoup]:
    return [load(Path(f)) for f in sorted(glob.glob(str(SNAP / kind / "*" / "index.html")))]


def page_template(soups: list[BeautifulSoup], name: str, loops: dict[str, str] | None = None,
                  repeat: dict[str, str] | None = None, rep: BeautifulSoup | None = None) -> None:
    """loops: loop item class (e.g. 'elementor-510') -> item template file name.
    repeat: data-id of an element repeated as siblings -> item template file name."""
    loops = loops or {}
    repeat = repeat or {}
    for cls, fname in loops.items():
        items = [it for s in soups for it in s.select(f".e-loop-item.{cls}")]
        if items:
            write(fname, union_all(items))
    for rid, fname in repeat.items():
        items = [it for s in soups for it in s.select(f'[data-id="{rid}"]')]
        if items:
            write(fname, union_all(items))
    # empty the repeated parts before merging pages
    for s in soups:
        for cls in loops:
            for it in s.select(f".e-loop-item.{cls}"):
                it.decompose()
        for rid in repeat:
            for it in s.select(f'[data-id="{rid}"]'):
                it.decompose()
    singles = [s.select_one("[data-elementor-type='single-post'], [data-elementor-type='single-page'], [data-elementor-type='archive']") for s in soups]
    singles = [x for x in singles if x is not None]
    rep = copy.copy(rep or soups[0])
    target = rep.select_one("[data-elementor-type='single-post'], [data-elementor-type='single-page'], [data-elementor-type='archive']")
    if target is not None and len(singles) > 1:
        merged = union_all(singles)
        target.replace_with(merged)
    strip_head(rep)
    write(name, rep)


def main() -> None:
    progs = pages("program")
    page_template(progs, "program.html", loops={"elementor-510": "program-card.html"})
    page_template(pages("ergo"), "project.html")
    ths = [s for s in pages("theatre")]
    page_template(ths, "theatre.html")
    archive = load(SNAP / "theatre" / "index.html")
    page_template([archive], "theatres.html", loops={"elementor-1319": "theatres-row.html"})
    home = load(SNAP / "index" / "index.html")
    page_template([home], "home.html", loops={"elementor-275": "home-card.html"})
    gl = load(SNAP / "glossari" / "index.html")
    strip_head(gl)
    write("glossari.html", gl)


if __name__ == "__main__":
    main()
