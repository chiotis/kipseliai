// Environment for the functions. Secrets are set in the Netlify UI (Site configuration → Environment variables).
import { githubRepo } from './github';
import { staffList } from './auth';

declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;
export const env = (name: string): string | undefined =>
  (typeof Netlify !== 'undefined' ? Netlify.env.get(name) : undefined) ?? process.env[name];

export function setup() {
  const token = env('GITHUB_TOKEN');
  if (!token) throw new Error('GITHUB_TOKEN is not set in Netlify.');
  return {
    repo: githubRepo({ token, repo: env('GITHUB_REPO') || 'chiotis/kipseliai', branch: env('CONTENT_BRANCH') || 'main' }),
    staff: staffList(env('STAFF_KEYS')),
    site: (env('SITE_URL') || 'https://kipseli.eu').replace(/\/$/, ''),
  };
}
