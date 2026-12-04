# Κυψέλη (kipseli.eu)

Rebuild of the Kipseli observatory of ΔΙΑΖΩΜΑ programs as a static site on Netlify,
with content edited by staff through a Claude MCP connector. A push to `main` builds
and deploys everything.

## Content migration

`scripts/scrape_wp.py` reads the public WordPress site (REST API + rendered pages) and writes
`content/` (programs, projects, theatres, pages, media list), `migration/uploads/` (files),
`migration/snapshot/` (raw HTML and CSS for the exact copy) and `migration/report.md`.
It runs in GitHub Actions (`.github/workflows/scrape.yml`).
