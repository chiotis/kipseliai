import type { APIRoute } from 'astro';
import { content } from '../../../lib/content';
import { renderTheatre } from '../../../lib/render';

export function getStaticPaths() {
  return content().theatres.map((t) => ({ params: { slug: t.slug }, props: { t } }));
}
export const GET: APIRoute = ({ props }) =>
  new Response(renderTheatre((props as any).t), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
