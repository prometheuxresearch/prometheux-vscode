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

**Run it:** in `report.vada`, click ⚡ in the editor title (or Cmd/Ctrl+Alt+Enter). It pulls in
`people.vada`, `org.vada` and `payroll.vada`, asks for `as_of` (any value, e.g. `2026-12-08`), and the
Results panel shows four managers, Ada first with a team of 6 and 730,000 of payroll. ⚡ on
`org.vada` (no `@output`) shows every predicate its rules derive: `reports_to`, `manages`, `team_size`.

**Why is this row here?** In the results of `report.vada`, hover Ada's row and click **?**. The
**Why is this row here?** view shows the rule in `report.vada`, then `team_size` (an aggregate in
`org.vada`), `payroll_under` (in `payroll.vada`), Ada's `works_in` fact and her row of
`employees.csv`. Click any step to jump to it.

**Local or platform:** with an account connected, ▶ runs on the platform by default. Click
`$(cloud) Platform` in the status bar and pick "Always run every file in good locally" (or "every
file in the workspace" for the whole tour): ▶ (and Cmd/Ctrl+Shift+Enter) now runs those files on
vadalog-lite, and `.vscode/settings.json` holds the rule.
`engine_only.vada` can't run locally: its local run offers "Run on Platform" / "Always Run on
Platform".

Then break something in a good file and watch the squiggle follow you, e.g. delete a `)` or rename a
variable in one place only. Undo and it clears.

## `broken/`: one mistake per file

| File | Expect |
| --- | --- |
| `missing_paren.vada` | Red at the **end of line 4**, right after `M`, where the `)` is missing (not at the start of line 5). |
| `arity.vada` | Red on line 4: `team` has 2 arguments on line 3 and 3 here. |
| `variables.vada` | Yellow under `Boss` (line 5, not bound in the body) and under `Salary` (line 7, used once), not under the whole rule. |
| `typo_predicate.vada` | Yellow on `reprots_to`: defined nowhere, so always empty. Cmd+click it: nothing. Cmd+click `employee`: `good/people.vada`. |
| `typo_function.vada` | Yellow "Unknown function to_uper". Compare `as_date` in `engine_only.vada`, which is only blue. |
| `annotation.vada` | Red on `@ouptut`: not an annotation. |

Hover any squiggle for the message; the **Problems** panel (Cmd+Shift+M) lists them all, with source
`vadalog-lite`.

## Settings

`prometheux.localCheck.enabled` turns the check off; `prometheux.localCheck.vlitePath` points it at a
specific `vlite`.
