// Bundles content/*.json into one file for the MCP function's list tools.
import fs from 'node:fs';
import path from 'node:path';
const read = (d) => fs.readdirSync(path.join('content', d)).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join('content', d, f), 'utf8')));
const tax = JSON.parse(fs.readFileSync('content/taxonomies.json', 'utf8'));
const bundle = {
  programs: read('programs'),
  projects: read('projects'),
  theatres: read('theatres'),
  funding_programmes: (tax.money || []).map((m) => m.name),
};
fs.mkdirSync('netlify/generated', { recursive: true });
fs.writeFileSync('netlify/generated/content.json', JSON.stringify(bundle));
console.log(`MCP bundle: ${bundle.programs.length} programmes, ${bundle.projects.length} projects, ${bundle.theatres.length} theatres`);
