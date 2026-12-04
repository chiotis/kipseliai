import type { APIRoute } from 'astro';
import { renderTheatres } from '../../lib/render';

export const GET: APIRoute = () =>
  new Response(renderTheatres(1), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
