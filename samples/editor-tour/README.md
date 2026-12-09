# Editor tour

Files to try the local Vadalog check and Go to Definition. Everything works without an account.
`test/unit/editorTour.test.mjs` checks that each file shows what it says it shows.

## Open it

From a clone of this repo, with `vlite` (vadalog-lite) on your PATH:

```bash
npm run build
code --extensionDevelopmentPath="$PWD" samples/editor-tour
```

In that window, don't press F5: it would try to *debug* the `.vada` file.

## `good/`: no red or yellow squiggles

A small company: people and departments, the reporting chain, payroll, a report. Each file builds on
the others, so Cmd+click (or F12) moves between them.

| File | Try |
| --- | --- |
| `people.vada` | The inputs: an `@bind` to `../data/employees.csv`, and `works_in` facts. |
| `org.vada` | Uses `employee` without defining it, and there's no "always empty" warning: the check knows `people.vada` defines it. Cmd+click `reports_to` on line 9: two rules, so a peek list. |
| `payroll.vada` | `:-` and `~` (the engine's other syntax) are accepted. `${as_of}` has no `@param` and is not an error: runtime parameters are fine. |
| `report.vada` | One rule reading four predicates from three files. Cmd+click each: `employee` → the `@bind`, `works_in` → the facts, `team_size` → `org.vada`, `payroll_under` → `payroll.vada`. Cmd+hover shows the definition without leaving the file. |
| `engine_only.vada` | Valid on the engine, not runnable locally: blue information on the iceberg `@bind`, the SQL body and `as_date`. `@model` gets nothing. |

**Live results:** open `ownership/control.vada`: above each rule, the rows it derives (`ubo · 1,160
rows`). Change `T > 0.5` to `T > 0.7` and watch every lens update as you type: `ubo` drops to 294
rows (`−866 since saved`). Click `empire`'s lens (156 → 107 owners): the rows your edit added are
green, the ones it removed struck through (an owner whose company count changed shows as one of
each). Lists over the row cap (`prometheux.results.maxRows`, 1,000) compare counts only. Undo, or
save to make it the new baseline. **Scratch:** click 🧪 in the editor title and type
`sanctioned_ubo(P, C) <- ubo(P, C), person(P, _, _, 1).`: the answer shows in Results as you type.

**Evaluate a piece of a rule:** in `playground.vada` (or `good/payroll.vada`), select
`price(X, Y, P1), flight(Y, Z, P2)` and right-click → **Evaluate Selection**: every way a priced
route continues with one more flight, before the sum. With nothing selected, it evaluates the item
under the cursor.

**Hover:** in `playground.vada` or `network/analysis.vada`, hover any predicate, even one in a rule
body or an `@output`, for its rows and where it is defined, without clicking anything.

**Pin it:** run `ownership/risk.vada` live and click `📌 Expect these rows` next to `risk_report`
(6 rows): `risk.expected.json` appears and the lens says `✓ as expected`. Now change `T > 0.5` in
`control.vada`: `risk_report` turns `✗ … vs expected`, the Test panel (flask icon in the activity bar)
lists it as failed with a diff of the rows; undo, and it's green again. Delete `risk.expected.json`
to start over.

**Explore:** click the `price` lens in `playground.vada` (or run any file), type `LON` in the filter,
click the `P` header to sort, then **Chart** for the prices as bars and **Graph** for the routes as a
network; click a city to focus on its connections.

**Run it:** in `report.vada`, click ⚡ in the editor title (or Cmd/Ctrl+Alt+Enter). It pulls in
`people.vada`, `org.vada` and `payroll.vada`, asks for `as_of` (any value, e.g. `2026-12-08`), and the
Results panel shows four managers, Ada first with a team of 6 and 730,000 of payroll. ⚡ on
`org.vada` (no `@output`) shows every predicate its rules derive: `reports_to`, `manages`, `team_size`.

**Why is this row here?** In the results of `report.vada`, hover Ada's row and click **?**. The
**Why is this row here?** view shows the rule in `report.vada`, then `team_size` (an aggregate in
`org.vada`), `payroll_under` (in `payroll.vada`), Ada's `works_in` fact and her row of
`employees.csv`. Click any step to jump to it.

**Why is this empty?** In `ownership/flows.vada`, change the default of `min_amount` to a huge value
(`@param("min_amount", 999999999.0).`) and run it. `internal_total` comes back empty: click **Why is
this empty?** next to it. The Why view follows `internal_total` →
`internal_sum` → `internal_transfer` and stops at the step `A >= ${min_amount}`, where the rows run
out. In `ownership/risk.vada`, right-click `clean` → **Trace Rows Through Rules**: 342 of 350 owned
companies are kept, and under `~exposed(C, _)` the 8 dropped ones, each with the `exposed(...)` fact
that blocks it; click one to see which sanctioned owner controls it and through which chain. On
`risk_report`, the 5 sanctioned people who drop out at `exposed_count` (they control no company).
In `broken/typo_predicate.vada`, right-click `named` → **Trace Rows Through Rules** to see
`chain` empty because `reprots_to` is defined nowhere.

**Local or platform:** with an account connected, ▶ runs on the platform by default. Click
`$(cloud) Platform` in the status bar and pick "Always run every file in good locally" (or "every
file in the workspace" for the whole tour): ▶ (and Cmd/Ctrl+Shift+Enter) now runs those files on
vadalog-lite, and `.vscode/settings.json` holds the rule.
`engine_only.vada` can't run locally: its local run offers "Run on Platform" / "Always Run on
Platform".

Then break something in a good file and watch the squiggle follow you, e.g. delete a `)` or rename a
variable in one place only. Undo and it clears.

## `ownership/`: a bigger pipeline

Five related CSVs in `data/ownership/` (300 people, 500 companies, 1,350 shareholdings, 6,000
transfers; generated by fakegen from `spec.json` there) and four files that build on each other:

| File | What it computes |
| --- | --- |
| `inputs.vada` | The five `@bind`s with their `@mapping`s. |
| `control.vada` | Company control, the classic Vadalog program: recursive, with an `msum` inside the recursion. `ubo` = the people at the top of each chain (1,160 rows). |
| `flows.vada` | Large transfers between two companies with the same owner (`${min_amount}` with a default), per-owner totals, and clusters of companies linked by transfers over 2M (`#CC`). |
| `risk.vada` | Sanctioned owners, the companies they control (`~` for the clean ones), and the money those companies sent out. |

Run `risk.vada` (each run takes about 30 ms). Six sanctioned owners, Gregory Ramos (PA) first. Click
**?** on his row: the tree shows he controls C-0478 directly (72%) and C-0475 *through* C-0478
(73%), down to the shareholding rows of the CSVs, so you can follow the control chain step by step.
Aggregates list what they were computed from when that's exact; `money_out`, which joins two
inputs, shows its count only ("not listed").

## `network/`: a rail network to look at

`rail.vada`: 21 European cities, 32 lines (both ways) with travel times. `analysis.vada` builds on it:
the fastest time between any two cities (`#ASP`), cities one change apart, hubs, PageRank, and the
lines on the fastest route between two cities.

Open `rail.vada`, click the `link` lens, then **Graph**: the network as a map; click PAR to see its
lines. In `analysis.vada`, **Graph** on `on_route` draws the fastest London → Rome route (LON → PAR →
ZRH → MIL → ROM, 12.6 h); change `@param("to", "ROM")` to `"STO"` and watch the route redraw as you
type. **Chart** on `connections` or `importance` ranks the hubs.

## `broken/`: one mistake per file

| File | Expect |
| --- | --- |
| `missing_paren.vada` | Red at the **end of line 4**, right after `M`, where the `)` is missing (not at the start of line 5). |
| `arity.vada` | Red on line 4: `team` has 2 arguments on line 3 and 3 here. |
| `variables.vada` | Yellow under `Boss` (line 5, not bound in the body) and under `Salary` (line 7, used once), not under the whole rule. |
| `typo_predicate.vada` | Yellow on `reprots_to`: defined nowhere, so always empty. Cmd+click it: nothing. Cmd+click `employee`: `good/people.vada`. |
| `typo_function.vada` | Yellow "Unknown function to_uper". Compare `as_date` in `engine_only.vada`, which is only blue. |
| `annotation.vada` | Red on `@ouptut`: not an annotation. |

Put the cursor on a squiggle and press Cmd/Ctrl+. for a fix: `Replace Salary with _` in
`variables.vada`, `Change reprots_to to reports_to` in `typo_predicate.vada`, `Change to_uper to
to_upper` in `typo_function.vada`, `Change @ouptut to @output` in `annotation.vada`; and on any rule,
`Add @output(…)`.

Hover any squiggle for the message; the **Problems** panel (Cmd+Shift+M) lists them all, with source
`vadalog-lite`.

## Settings

`prometheux.localCheck.enabled` turns the check off; `prometheux.localCheck.vlitePath` points it at a
specific `vlite`.
