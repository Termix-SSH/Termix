# UI parts

The parts every Termix screen is built from. Open `http://localhost:5173/?gallery` while `npm run dev` runs to see each
one in every state, in dark and light, with a theme editor to try values.

## Values

- Every color, line, corner, spacing step, size, font and shadow comes from `src/ui/theme/tokens.ts`. Don't write a
  raw value anywhere else. `node scripts/generate-theme-css.mjs` turns the tokens into `src/ui/theme/tokens.css`.
- Tailwind's own scales are off, so classes like `p-3`, `h-row`, `rounded-control` and `bg-content` mean token values.
- Spacing steps are 4, 8, 12, 16 and 24 (`1`, `2`, `3`, `4`, `6`).
- Default sizes: tool row 38, action row 40, table head and rows 30, controls 28, status bar 24, sidebar 250, side
  list 320, list 220, icons 16, touch targets 44 on a phone.
- Type: the system font, one monospace for terminals, code, paths and ids. Sentence case, no all caps.
- Icons: Octicons from `icons.ts`. Lucide is only for old plugin manifests in the plugin area.

## Lines and backgrounds

- Where two areas meet there is exactly one line, in the line color and width. `Pane` draws it on its top or left
  (`edge`), the table draws its own rows. Nothing else sets a border.
- The only other border colors are focus, error and the active tab's accent.
- Two backgrounds: frame (tab bar, sidebar, status bar) and content (everything else). Say which with `area` on
  `Pane`. Rows and toolbars are told apart by lines, never by a shade.
- Menus, dialogs and toasts float: frame color, a line all around, and the only parts with a shadow.
- Hover, normal buttons and folder bars use the hover color. Selected rows use the selected color.

## Layouts

Every screen is one of five, from `layouts/layouts.tsx`:

- `FullLayout`: content fills the area. Terminal, remote desktop, editors and viewers.
- `TableLayout`: one action row, then a table edge to edge.
- `ListDetailLayout`: a list at the left, the item at the right, Save pinned at the bottom.
- `CardsLayout`: one action row, then cards on the shared grid.
- `ShortFormLayout`: one narrow centered column. Login, first run, Add host.

On top of those only: `SideList`, menus, small dialogs, confirms and toasts. No page titles.

## Motion

Nothing animates. Menus, dialogs, tabs, tooltips and hover colors appear and go at once. Only the spinner, progress
bars, live data, things being dragged and the terminal cursor move. With reduced motion on, the spinner becomes text.

- Every click shows something within 100 ms, the result or a busy state on what was clicked.
- No spinner for things done in under 300 ms (`useDelayedBusy`, `LoadingState`).
- Small changes show at once and go back with a message if the server says no. Deletes, power actions and anything on
  a remote server show busy until they really happened.

## Other rules

- One main button per screen. At most two ways to do a thing.
- No setting without a reason.
- Every row has a right click menu with the same items as its row menu button.
- On a phone nothing is hover only, and touch targets are at least 44.
- Shortcuts never take Ctrl+B, Ctrl+K, Ctrl+R, Ctrl+W or other shell keys while a terminal has focus.
- All text goes through `t()`.

## Checks

- `node scripts/check-ui-drift.cjs` (in `npm run lint`) fails on raw values, default scales, arbitrary values,
  uppercase, Lucide outside the plugin area, borders and shadows outside this folder, and any animation. Old files are
  in `scripts/ui-drift-allowlist.json`; the counts there only go down (`--update` lowers them).
- `node scripts/check-borders.mjs --url <page> --scroll` reads the lines a page really draws and fails on a wrong
  color or width, double lines, gaps at corners, missing lines and wrong backgrounds. `--gallery <dev url>` runs the
  whole gallery, `--self-test` checks the checker.
