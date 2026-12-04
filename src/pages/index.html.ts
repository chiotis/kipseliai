import type { APIRoute } from 'astro';
import { renderHome } from '../lib/render';

export const GET: APIRoute = () =>
  new Response(renderHome(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
