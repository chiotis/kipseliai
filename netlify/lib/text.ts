// Small text helpers shared by the MCP tools.
import * as cheerio from 'cheerio';

const GREEK: Record<string, string> = {
  α: 'a', ά: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', έ: 'e', ζ: 'z', η: 'i', ή: 'i', θ: 'th', ι: 'i', ί: 'i', ϊ: 'i', ΐ: 'i',
  κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', ό: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', ύ: 'y', ϋ: 'y', ΰ: 'y',
  φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o', ώ: 'o',
};

/** Greeklish URL slug, in the style WordPress produced for the existing pages. */
export function slugify(title: string, maxLen = 120): string {
  let s = title.toLowerCase().replace(/\./g, '')
    .replace(/ου/g, 'ou').replace(/ού/g, 'ou')
    .replace(/αι/g, 'ai').replace(/ει/g, 'ei').replace(/οι/g, 'oi')
    .replace(/μπ/g, 'mp').replace(/ντ/g, 'nt').replace(/γκ/g, 'gk');
  s = [...s].map((c) => GREEK[c] ?? c).join('');
  s = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > maxLen) s = s.slice(0, maxLen).replace(/-[^-]*$/, '');
  return s || 'ergo';
}

/**
 * Accepts HTML or plain text. Plain text becomes paragraphs (blank line = new paragraph).
 * Scripts, styles, event handlers and javascript: links are removed.
 */
export function cleanHtml(input: string): string {
  const raw = input.trim();
  if (!raw) return '';
  const html = /<(p|div|ul|ol|li|h[1-6]|table|blockquote|br)\b/i.test(raw)
    ? raw
    : raw.split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('\n');
  const $ = cheerio.load(html, null, false);
  $('script, style, link, meta, object, embed, form, input, button').remove();
  $('*').each((_, el: any) => {
    for (const name of Object.keys(el.attribs || {})) {
      const v = String(el.attribs[name]).trim().toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && v.startsWith('javascript:'))) $(el).removeAttr(name);
    }
  });
  return `\n${$.html().trim()}\n`;
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const euro = (n: number) => '€' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** File name safe for /wp-content/uploads: keeps Greek letters, drops spaces and odd characters. */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).normalize('NFC');
  const ext = (dot > 0 ? name.slice(dot + 1) : 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
  const clean = base.replace(/[\s_]+/g, '-').replace(/[^\p{L}\p{N}.\-]+/gu, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return `${clean || 'file'}.${ext || 'bin'}`;
}

/**
 * For the short "status" and "next step" fields, which the original site stored as plain text
 * with this exact whitespace around it. Tags are dropped; line breaks become <br>.
 */
export function statusText(input: string): string {
  const t = input.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').trim();
  if (!t) return '';
  return `\n\t\t\t\t\t\t\t\t\t${escapeHtml(t).replace(/\n+/g, '<br>')}\t\t\t\t\t\t\t\t`;
}
