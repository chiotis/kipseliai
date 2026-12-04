import type { APIRoute } from 'astro';
import { renderStatic } from '../../lib/render';

export const GET: APIRoute = () =>
  new Response(renderStatic('glossari.html'), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
