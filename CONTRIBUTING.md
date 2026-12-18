# Contributing

This repo is all of Termix: the server, the web app, the desktop app and the plugin runtime. Read [GOALS.md](GOALS.md)
before you suggest or build a feature.

## What gets merged

Small features and fixes are welcome: an option, a column, a shortcut, a better message, a bug fix, a translation fix.

Large features are not taken here, and pull requests for them are closed. That means a new page or tool, a new
protocol, an integration with another product, a new background service, or a rework of a whole screen. Build those
as a community plugin instead. One person maintains Termix, and every feature in it has to be kept working for years.

A feature has to pass the questions in GOALS.md: it helps you connect to or look after a server, most people would use
it, one person can maintain it, the app stays as fast, and it could not just be a plugin. If you are not sure, open an
issue and ask before you write the code.

## Running it

You need Node.js 24 (see `.nvmrc`), npm and Git.

```sh
git clone https://github.com/Termix-SSH/Termix
cd Termix
npm install
npm run dev
```

The app is at http://localhost:5173 and the API at http://localhost:30001. The first account you make is the admin.
Backend changes restart the backend. `npm run dev:electron` does the same with the desktop app, `npm run dev -- --fresh`
starts from empty data, and `npm run dev -- --help` lists the rest.

```sh
npm test             # unit tests
npm run type-check
npm run lint         # lint and the repo checks
npm run format       # Prettier
npm run build:backend
```

## Where things live

- `src/backend` is the server. `src/ui` is the web app, which the desktop app also shows. `electron` is the desktop
  shell.
- Each built-in feature has its backend in `src/backend/features/<id>/` and its screens in `src/ui/features/<id>/`,
  like `ssh-terminal`, `file-manager` or `docker`. Its tests go in `src/backend/tests/features/<id>/` and
  `src/ui/tests/features/<id>/`.
- Other tests mirror the source tree under `src/backend/tests/` and `src/ui/tests/`.
- Shared screen parts are in `src/ui/components`, and their rules are in `src/ui/components/README.md`.
- `packages/plugin-sdk` is what plugins build against. `packages/plugin-kit` is the frozen copy of the UI parts that
  plugin screens use, so changes to the app don't change plugins.

## Rules

- Never hardcode text. Use `t()` and add the English string to `src/ui/locales/en.json`. Other languages are
  translated automatically. If a translation is wrong, fix it in that language's file.
- Every color, line, corner, spacing and size comes from a token in `src/ui/theme/tokens.ts`. No animations.
  `node scripts/check-borders.mjs --url <page>` checks a screen's lines and backgrounds.
- A heavy library loads only when its screen opens or its route is first used.
- New features and changed functions need tests, and every bug fix needs a test that fails without it. Coverage stays
  over 80 percent.
- A new route needs an OpenAPI comment like the routes around it and an entry in `authz.json`. Server errors never send
  error text to the client.
- Keep files under about 800 lines and comments short.
- Add a line to `CHANGELOG.md` under the next version for anything users will notice.
- Commit messages are short and start with `feat:`, `fix:` or `chore:`.

## Pull requests

Fork the repo, make a branch from the current `dev-*` branch, and open the pull request against that branch. Say what
it changes and link the issue. `npm test`, `npm run lint` and `npm run format:check` must pass.

Security problems go through a private report, never a pull request or issue. See
[SECURITY.md](https://github.com/Termix-SSH/.github/blob/main/SECURITY.md).

## Plugins

Start from the [plugin template](https://github.com/Termix-SSH/Termix-Plugin-Template) and list your plugin in the
[community registry](https://github.com/Termix-SSH/Termix-Registry). A plugin talks to Termix only through
`@termix-ssh/plugin-sdk` and runs in its own process and frame.

## Help

Ask in the [Discord](https://discord.gg/jVQGdvHDrf) server.
