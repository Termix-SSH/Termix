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
- Icons: Octicons from `icons.ts`, one icon per meaning. Lucide is only for old plugin manifests in the plugin area.
- Themes: Dark and Light plus the presets in `src/ui/theme/presets/`. Every preset has to pass the contrast check in
  `src/ui/theme/contrast.ts`. The gallery shows any of them with `?gallery&look=<preset id>`.

## Corners

- Rounded with `rounded-control`: buttons, inputs, search boxes, selects, text areas, switches, sliders and their
  handles, menu items, tool and tab pills. In a button group or segmented control the first and last item round
  their outer corners.
- Rounded with `rounded-card`: menus, popovers, dialogs, toasts, tooltips, cards, section cards, and every box or
  panel inside content (lists in a box, previews, log blocks, the Advanced block, the empty pane picker).
- Rounded with `rounded-pill`: badges, state pills, counts and tags.
- Square: only parts that run edge to edge in the window. Sidebar, tab bar, tool row, action row, status bar, split
  panes, the side list, a table or list that fills its pane, and table and list rows.

## Lines and backgrounds

- Where two areas meet there is exactly one line, in the line color and width. `Pane` draws it on its top or left
  (`edge`), the table and list draw their own rows, cards draw their own box. Nothing else sets a border, and nothing
  is boxed twice.
- The only other border colors are focus, error and the active tab's accent.
- Two areas: frame (tab bar, sidebar, status bar) and content (everything else). Say which with `area` on `Pane`.
  Rows and toolbars are told apart by lines, never by a shade.
- Cards and section cards use the frame color with a line around them. The Advanced block inside a section card uses
  the content color.
- Inputs, search boxes, selects and text areas use `bg-field`, which differs from every area under it.
- Menus, dialogs and toasts float: frame color, a line all around, and the only parts with a shadow.
- Hover, normal buttons and folder bars use the hover color. Selected rows use the selected color. A hover fills its
  own area and never covers the lines around it.

## Layouts

Every screen is one of five, from `layouts/layouts.tsx`:

- `FullLayout`: content fills the area. Terminal, remote desktop, editors and viewers.
- `TableLayout`: one action row, then a table edge to edge.
- `ListDetailLayout`: a list at the left, the item at the right as section cards. On a phone the item is a sub page.
- `CardsLayout`: one action row, then cards on the shared grid. Dashboard, Host metrics and a host's Overview can all
  be edited and dragged.
- `ShortFormLayout`: one narrow centered column. Login, second factor setup and the first host in first run.

On top of those only: `SideList`, menus, small dialogs, confirms and toasts. No page titles.

## Keyboard and screen readers

- Every field and icon button has a name. A control in a `FormRow` takes the label of its row, an `IconButton` takes
  `label`. The lint rule `a11y/control-name` fails on one without a name. A placeholder is not a name.
- A list, tree, grid or tab row is one Tab stop. Arrow keys, Home and End move inside it (`moveBetweenTabs`).
- A part that takes every key (terminal, remote screen) sets `data-takes-keys`, so Ctrl+Shift+F6 leaves it.
- Every drag has a menu item or a key that does the same.
- Focus shows with a token look from the kit, is never under a bar, and goes back where it was when a float closes.
- `role="status"` for a result people wait for, `role="alert"` for an error. Never for a percent or a live number.
- `npm run test:a11y` runs axe-core on every screen, then the main jobs with the keyboard alone. CI runs it too. A
  finding that is not a fault goes in `scripts/a11y/exceptions.json` with a reason.

## Cards

- `Card` has one header: icon and title once, actions at the right. Then the body, and an optional footer pinned to
  the bottom. Never a second box inside it.
- A card's search and filters go in its `toolbar` row. Header buttons sit in the `card-head` row.
- Every card grid is `CardGrid` (`card-grid/`). Its layouts read every older saved shape in `card-grid/layout.ts`.

## Forms and settings

- Each group of fields is a `SectionCard`: a header row with the title and optional actions at the right, then rows.
- Each row is a `FormRow`: a fixed label column (`form-label`) and the field beside it. On a phone the label goes
  above the field.
- Advanced fields go in their own block (`AdvancedBlock`) inside the same card, full width with its own background.
  Never indented.
- Add and edit forms are a `FormPage`: the `FormActionRow` on top (title, main action first, then the others, Cancel
  at the end), then the scrolling cards. Small forms inside a card end with `FormActions`.

## Sub pages

- Import, editors, share, copy to host, run on hosts and other pages opened from a screen open inside their tab with
  `InlineView` or `SubPage` (`sub-page.tsx`): a header row with Back, the title and actions at the right. Escape and
  the browser back button go back.
- Nothing covers the sidebar or the frame. Full screen is only for pop-out windows (`StandaloneWindow`) and the
  diagnostics page.

## One of each

- `Select` (`select.tsx`) is the only select, searchable once it has more than 8 options. `SearchBox` is the only
  search input. `ButtonGroup` (`button.tsx`) is both the segmented choice and the joined buttons.
- `List`, `ListGroup` and `ListRow` (`list.tsx`) are the only list rows. `Table` is the only table.
- `ConnectionScreen` (`connection/`) is the only connecting, failed and dropped screen for every tool.
- `EmptyState` for every empty view, with one main action. `Slider` shows its value with `valueText`,
  and places on it with `marks`.
- `ToolTab` is a tool pill, `BarTab` a window tab (`frame-kit.tsx`). `BarMenu` is every menu that opens up from the
  bottom bar. `Facts` and `StatStrip` show label and value pairs.

## Buttons, links and menus

- One main button per screen. At most two ways to do a thing.
- One add button (`AddButton`): icon and text in an action row, icon only with a tooltip in a tight header. Always the
  same icon.
- Docs links are the small help button (`DocsLink`) in the action row or a section header, never loose text.
- Row actions are always visible. Every row has a right click menu with the same items as its row menu button.
- All menus share `menu-styles.ts`. When any item has an icon, every item keeps the icon column so the labels line up.

## Motion

Nothing animates. Menus, dialogs, tabs, tooltips and hover colors appear and go at once. Only the spinner, progress
bars, live data, things being dragged and the terminal cursor move. With reduced motion on, the spinner becomes text.

- Every click shows something within 100 ms, the result or a busy state on what was clicked.
- No spinner for things done in under 300 ms (`useDelayedBusy`, `LoadingState`).
- Small changes show at once and go back with a message if the server says no. Deletes, power actions and anything on
  a remote server show busy until they really happened.

## Other rules

- No setting without a reason. A setting whose feature is off is not shown.
- On a phone nothing is hover only, and touch targets are at least 44.
- Shortcuts never take Ctrl+B, Ctrl+K, Ctrl+R, Ctrl+W or other shell keys while a terminal has focus.
- All text goes through `t()`.

## Checks

- `node scripts/check-ui-drift.cjs` (in `npm run lint`) fails on raw values, default scales, arbitrary values,
  uppercase, Lucide outside the plugin area, borders and shadows outside this folder, and any animation. There is no
  allowlist: any fault fails.
- `node scripts/check-borders.mjs --url <page> --scroll` reads what a page really draws and fails on a wrong line
  color or width, double lines, gaps at corners, missing lines, wrong backgrounds, square corners on boxed parts,
  floats and filled controls, fields on the color under them, and menu labels that don't line up. `--gallery <dev
url>` runs the whole gallery, `--self-test` checks the checker.
- Some rules have no tool yet and are checked in review: the add button look, docs link placement, sub pages staying
  in their tab, one header per card, hover inside its area and the section card form layout.
