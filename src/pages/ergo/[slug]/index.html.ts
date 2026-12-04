import type { APIRoute } from 'astro';
import { content } from '../../../lib/content';
import { renderProject } from '../../../lib/render';

export function getStaticPaths() {
  return content().projects.map((p) => ({ params: { slug: p.slug }, props: { p } }));
}
export const GET: APIRoute = ({ props }) =>
  new Response(renderProject((props as any).p), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
