// Loads the JSON content that the site is built from (content/*).
import fs from 'node:fs';
import path from 'node:path';
import type { ProgramMap } from './map';

const ROOT = process.cwd();
const dir = (d: string) => path.join(ROOT, 'content', d);

function readAll<T>(d: string): T[] {
  return fs
    .readdirSync(dir(d))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir(d), f), 'utf8')) as T);
}

export interface Link { label: string | null; url: string | null; file?: string | null }
export interface Step { n: number; key: string; title: string; status: 'done' | 'pending' | 'unknown'; note: string | null; links: Link[] }
export interface Program {
  id: number; slug: string; title: string; category: string | null; category_label: string;
  intro_html: string; steps: Step[]; projects: string[]; home_order: number | null;
  map?: ProgramMap | null;
  wp: { id: number; link: string; date: string; modified: string; categories: number[] };
}
export interface Project {
  id: number; slug: string; title: string; program: string | null; funding_programme_terms: string[];
  stages: Record<'maturation' | 'inclusion' | 'tender' | 'works' | 'completion', boolean | null>;
  maturation_checks: Record<'physical_object' | 'final_beneficiary' | 'implementing_body' | 'budget' | 'timeline' | 'study', boolean | null>;
  documents: Link[]; gallery: { src: string; full: string | null; alt: string }[];
  identity: { funding_programme: string; final_beneficiary: string; implementing_body: string; budget: string; timeline: string; budget_eur: number | null };
  physical_object_html: string; purpose_html: string; status_html?: string; next_step_html?: string;
  wp: { id: number; link: string; date: string; modified: string; categories: number[]; money: number[] };
}
export interface Theatre {
  id: number; slug: string; title: string;
  at_a_glance: Record<'geophysical_surveys' | 'expropriations' | 'excavations' | 'restoration_studies' | 'restoration_works', boolean | null>;
  status_html: string; next_step_html: string; more_info_url: string | null;
  wp: { id: number; link: string; date: string; modified: string };
}

let cache: { programs: Program[]; projects: Project[]; theatres: Theatre[] } | null = null;

export function content() {
  if (!cache) {
    cache = {
      programs: readAll<Program>('programs'),
      projects: readAll<Project>('projects'),
      theatres: readAll<Theatre>('theatres'),
    };
  }
  return cache;
}

export const programBySlug = (s: string) => content().programs.find((p) => p.slug === s);
export const projectBySlug = (s: string) => content().projects.find((p) => p.slug === s);
