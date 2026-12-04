import type { APIRoute } from 'astro';
import { content } from '../../../lib/content';
import { renderProgram } from '../../../lib/render';

export function getStaticPaths() {
  return content().programs.map((p) => ({ params: { slug: p.slug }, props: { p } }));
}
export const GET: APIRoute = ({ props }) =>
  new Response(renderProgram((props as any).p), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
