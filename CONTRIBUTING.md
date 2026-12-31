# Contributing

This repo is all of Termix: the server, the web app, the desktop app and the plugin runtime.

Pull requests that add large new features may not be merged.

## Running it

You need Node.js 24 (see `.nvmrc`), npm and Git. Some packages compile native code on install, so you also need
Python 3 and a C++ toolchain (`build-essential` on Debian, the Xcode command line tools on macOS, the Visual Studio
Build Tools on Windows).

`package.json` and `package-lock.json` list every library. Two parts are written in Rust and need
[rustup](https://rustup.rs) only when you change or package them:

- The remote desktop engine (`native/remote-desktop-engine`). Its built WASM file is committed. After a change run
  `npm run build:engine`, which needs the `wasm32-unknown-unknown` target and `wasm-bindgen-cli`.
- The desktop plugin sandbox (`native/plugin-jail`), with the toolchain in its `rust-toolchain.toml`.

The release builds are in `docker/Dockerfile` (server) and `.github/workflows/electron.yml` (desktop).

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

## Tests

| What                            | Where it runs                                  | How to run it yourself                                                |
| ------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| Unit and component tests        | Every pull request (PR Check)                  | `npm test`                                                            |
| Permission check of every route | Every pull request (PR Check)                  | `npm run build:backend`, then `npm run test:authz`                    |
| Accessibility of every screen   | Pull requests and dev branches (Accessibility) | `npm run build:backend:core`, then `npm run test:a11y` (needs Docker) |
| Postgres and MySQL              | Every pull request (PR Check)                  | `npm run verify:dialect -- <database url>`                            |
| Plugins built to break out      | Pull requests and pushes that touch them       | `scripts/hostile`, needs Docker                                       |
| Speed and size budgets          | Pull requests and pushes                       | `scripts/budgets`                                                     |
| Desktop sandbox and smoke tests | Pull requests, pushes and desktop builds       | `.github/workflows/desktop-fence.yml`                                 |
| Coverage                        | Weekly and by hand                             | `.github/workflows/coverage.yml`                                      |

A failed check shows the test and the reason in its log on the pull request. A release also runs the checks in the
[release gate](https://github.com/Termix-SSH/Termix-Registry/blob/main/.github/workflows/release-gate.yml).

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

By contributing you agree that your work is licensed under Apache 2.0 and that you have the right to give it, as
[GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#6-contributions-under-repository-license)
say. How dependencies and scan findings are handled is in the
[dependency policy](https://docs.termix.site/security/dependencies).

Security problems go through a private report, never a pull request or issue. See
[SECURITY.md](https://github.com/Termix-SSH/.github/blob/main/SECURITY.md).

## Plugins

Start from the [plugin template](https://github.com/Termix-SSH/Termix-Plugin-Template) and list your plugin in the
[community registry](https://github.com/Termix-SSH/Termix-Registry). A plugin talks to Termix only through
`@termix-ssh/plugin-sdk` and runs in its own process and frame.

## Help

Ask in the [Discord](https://discord.gg/jVQGdvHDrf) server.
