# End to end tests

Playwright tests that use Termix like a person does, against a real server and a
real SSH host. They cover signing in (password and authenticator app), hosts,
terminal, sessions, files, remote desktop, tunnels, web page tabs, Docker, a full backup and
restore, and what an admin, a normal user and a view only user can do.

They are not part of `npm run test`. The tests of the API alone are in `api/` and
run with `npm run test:api`.

## The test host

The host needs SSH with password login, Docker, Python 3, RDP on 3389 and VNC on 5901. Use one you can afford to break, with about 1 GB of memory free: on a host that
swaps, tests run into their time limits. Put its logins in `~/.config/termix/e2e.env`,
or name another file with `TERMIX_E2E_ENV`. Never commit them.

```
E2E_SSH_HOST=
E2E_SSH_PORT=22
E2E_SSH_USER=
E2E_SSH_PASSWORD=
E2E_VNC_PASSWORD=
```

The tests make `~/termix-e2e` and the container `termix-e2e-web` there, and
remove both.

## Running

```bash
npx playwright install chromium
npm run build:backend:core
npm run e2e
```

Without an address the suite starts its own empty server on port 5190 and
removes it at the end. The backup test always uses its own, because a restore
replaces everything on the server.

To test a server that runs already, give its address and an admin account:

```bash
TERMIX_E2E_URL=http://localhost:5173 TERMIX_E2E_USER=<admin> TERMIX_E2E_PASS=<password> npm run e2e
```

One test: `npm run e2e -- files`.

## Test data

`npm run e2e:seed` fills the server in `TERMIX_E2E_URL` with the accounts and
hosts the tests use, and `npm run e2e:seed -- --clean` removes them. The suite
does both itself. Everything it makes is named `e2e-` or `E2E`. Set
`TERMIX_E2E_KEEP=1` to keep it after a run.

Termix lets one address delete 30 accounts in 15 minutes, and a run deletes five.
If it says `RATE_LIMITED` after many runs in a row, wait or restart the server.

## Pictures

`TERMIX_E2E_SHOTS=<folder> npm run e2e` saves a picture of every state the tests
reach as `area/page-state-theme-size.png`, dark and light, 1440x900 and 390x844.
An open menu closes on a phone, so menus only come in the desktop size. Don't
commit the pictures.
