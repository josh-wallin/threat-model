# Strike Assessment Tool

**Layered Air Defense Adjudicator — Middle East.** A browser tool for
wargames. It calculates how layered air defenses in the Middle East
engage Iranian missile and drone attacks: which defensive system engages
each threat, how many threats it destroys, how many interceptors it uses,
and how many threats get through.

- **Use the tool:** <https://josh-wallin.github.io/threat-model/>
- **User guide:** [docs/USER_GUIDE.md](docs/USER_GUIDE.md) ([PDF](docs/USER_GUIDE.pdf)): enter laydowns
  and attacks, run simulations, read and change results, and work with
  laydown and attack files.
- **Developer guide:** [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) ([PDF](docs/DEVELOPER_GUIDE.pdf)):
  structure, file formats, data stores, directory layout, how to run the
  tests, and known issues.
- **Engagement model:** [docs/ENGAGEMENT.md](docs/ENGAGEMENT.md): the
  engagement mathematics, Pk table, doctrine, overrides and replays.
- **Handoff:** [docs/HANDOFF.md](docs/HANDOFF.md): design decisions, data
  sources, history and open issues for maintainers.
  [CLAUDE.md](CLAUDE.md) holds the working rules that Claude Code loads in
  every session.

![The Strike Assessment Tool](docs/images/tool-overview.png)

## Quick start (development)

The site is static HTML, CSS and JavaScript, with no build step.

```bash
npm install
npx playwright install chromium
python3 -m http.server 8000     # then open http://localhost:8000/
npm test                        # unit tests
npm run e2e                     # browser checks
```

A push to `main` deploys the site through GitHub Pages. See the developer
guide before you change `data/defaults.json`: an hourly workflow
replaces it from the authoritative laydown on Box.
