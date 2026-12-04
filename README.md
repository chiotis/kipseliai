# Κυψέλη (kipseli.eu)

Rebuild of the Kipseli observatory of ΔΙΑΖΩΜΑ programs as a static site on Netlify,
with content edited by staff through a Claude MCP connector. A push to `main` builds
and deploys everything.

## Content migration

`scripts/scrape_wp.py` reads the public WordPress site (REST API + rendered pages) and writes
`content/` (programs, projects, theatres, pages, media list), `migration/uploads/` (files),
`migration/snapshot/` (raw HTML and CSS for the exact copy) and `migration/report.md`.
It runs in GitHub Actions (`.github/workflows/scrape.yml`).

## Staff updates through Claude (MCP connector)

`netlify/functions/mcp.ts` serves an MCP connector at `https://kipseli.eu/mcp/<personal key>`.
Staff add that address in Claude (Settings → Connectors → Add custom connector) and then ask Claude to
update programmes, steps, projects and theatres. Every change is a commit to `main` (author = the staff
member), so Netlify redeploys the site in about 2 minutes, and `list_recent_changes` shows who did what.

Tools: list_programs, get_program, update_program, update_program_step, set_program_projects,
list_projects, get_project, create_project, update_project, list_theatres, get_theatre, update_theatre,
upload_file_from_url, get_upload_page, list_recent_changes.

Files from a computer go through `https://kipseli.eu/upload/<personal key>` (netlify/functions/upload.ts,
up to 40 MB). It saves them under `public/wp-content/uploads/YYYY/MM/` and shows the path to give Claude.

Netlify environment variables (Site configuration → Environment variables, scope Functions):

- `GITHUB_TOKEN`: fine-grained GitHub token for chiotis/kipseliai with Contents: read and write.
- `STAFF_KEYS`: JSON list, one entry per person. Make an entry with
  `npm run staff-key -- "Μαρία Π." maria@example.org` and paste the printed JSON objects into a list.
  Remove a person's entry to revoke their access.
- Optional: `CONTENT_BRANCH` (default `main`), `SITE_URL` (default `https://kipseli.eu`).

Netlify project: "kipseli" (team speedly), test URL https://kipseli.netlify.app. After changing environment variables, redeploy so the functions pick them up.

Tests: `npm test` (edits content/ in place; undo with `git checkout content && git clean -fd content public/wp-content/uploads`).

Note: the scrape workflow copies the old WordPress site. Do not run it once staff edit here, or it will overwrite their changes.
