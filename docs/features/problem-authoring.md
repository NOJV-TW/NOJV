# Feature: Problem Authoring from the CLI

Acceptance spec for writing problems with `nojv problems`. The CLI calls the same `@nojv/application` functions as the edit page, so edit access, publish checks and storage limits are identical.

## Key code

- `packages/core/src/api/contract/problems.ts` — authoring operations, tag `Problem authoring`
- `apps/web/src/lib/server/api/router/problems.ts` — handlers
- `apps/web/src/routes/api/problems/[id]/bundle/+server.ts` — streaming bundle GET/PUT
- `packages/cli/src/commands/problem-authoring.ts` — commands
- `tests/integration/http/cli-authoring.test.ts`

## CLI

| Command                                                     | Does                                                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `problems create`, `problems edit <id>`                     | Create a draft; set title, statement, formats, difficulty, tags, limits, samples, judge |
| `problems delete <id> --yes`                                | Delete a draft                                                                          |
| `problems publish <id> [--public]`                          | Publish; `--public` publishes a public copy of a private problem                        |
| `problems fork <id>`                                        | Copy a published public problem into a private draft                                    |
| `problems pull <id> [dir]`, `problems push [dir] --yes`     | Download or replace the bundle (test cases, workspace, checker, interactor)             |
| `problems testcases list\|add\|update\|remove\|download`    | Subtasks and test cases                                                                 |
| `problems checker set\|get`, `problems interactor set\|get` | Judge scripts                                                                           |
| `problems workspace get\|set`, `problems images upload`     | Starter workspace and statement images                                                  |

Web-only: Advanced Mode images and test runs, ownership transfer, problem posts. A published problem cannot return to draft, so there is no `unpublish`.

## Acceptance criteria

- Given a teacher's CLI credential, when they create, edit and delete a draft, then each call succeeds and `GET /api/problems/{id}` reflects the edit.
- Given a student or another teacher, when they edit, upload to or read the test cases of someone else's draft, then the API answers `403` or `404` with problem details.
- Given a bundle pushed with `problems push`, when it is pulled, then it holds the same `testcases/`, `workspace/` and judge script entries; push replaces all of them and flattens subtasks into one set.
- Given a CLI credential, when it asks for the judge program in an exam context, then the API answers `403` `exam_cli_forbidden`.
