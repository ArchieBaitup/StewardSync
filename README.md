# StewardSync

Identity automation for organisations using CharitySuite or ChurchSuite with Microsoft 365 and Google Workspace.

Start here:
- [PROJECT.md](PROJECT.md): requirements, decisions, status
- [ARCHITECTURE.md](ARCHITECTURE.md): system design
- [ROADMAP.md](ROADMAP.md): phases, outstanding work, blockers
- [docs/research/FEASIBILITY.md](docs/research/FEASIBILITY.md): API feasibility with references
- [docs/deployment.md](docs/deployment.md): run it with Docker Compose
- [docs/setup](docs/setup/README.md): connecting CharitySuite, Microsoft 365 and Google
- [docs/compliance](docs/compliance/README.md): UK GDPR and security drafts

Try it locally with demo data: start Postgres and Redis, run the API and `pnpm --filter @stewardsync/web dev`, then `node apps/api/dist/cli/seed-demo.js` (development only). It prints a session cookie for a demo admin.
