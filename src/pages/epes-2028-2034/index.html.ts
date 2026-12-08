import type { APIRoute } from 'astro';
import { renderEpes } from '../../lib/render';

export const GET: APIRoute = () =>
  new Response(renderEpes(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
