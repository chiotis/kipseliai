import type { APIRoute } from 'astro';
import { renderTheatres, sortedTheatres, THEATRES_PER_PAGE } from '../../../../lib/render';

export function getStaticPaths() {
  const pages = Math.ceil(sortedTheatres().length / THEATRES_PER_PAGE);
  return Array.from({ length: Math.max(0, pages - 1) }, (_, i) => ({ params: { n: String(i + 2) } }));
}
export const GET: APIRoute = ({ params }) =>
  new Response(renderTheatres(Number(params.n)), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
