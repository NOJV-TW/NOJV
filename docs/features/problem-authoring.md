# Feature: Problem Authoring from the CLI

Acceptance spec for writing problems with `nojv problems`. The CLI calls the same `@nojv/application` functions as the edit page, so edit access, publish checks and storage limits are identical.

## Key code

- `packages/core/src/api/contract/problems.ts` — authoring operations, tag `Problem authoring`
- `apps/web/src/lib/server/api/router/problems.ts` — handlers
- `apps/web/src/lib/server/api/handler.ts` — streams bundle and testcase-archive downloads listed in `streamedDownloads`; `apps/web/src/lib/server/problem-bundle.ts` reads bundle uploads
- `packages/cli/src/commands/problem-authoring.ts` — commands
- `tests/integration/http/cli-authoring.test.ts`

## CLI

| Command                                                                | Does                                                                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `problems list --mine`                                                 | The problems you can edit, drafts and co-edited ones included, with status and visibility                   |
| `problems create`, `problems update <problem>`                         | Create a draft; set title, statement, formats, difficulty, tags, limits, samples, judge                     |
| `problems delete <problem> --yes`                                      | Delete a draft                                                                                              |
| `problems publish <problem> [--public]`                                | Publish; `--public` publishes a public copy of a private problem                                            |
| `problems reference <problem> <file>...`                               | Submit the reference solution that publishing requires                                                      |
| `problems fork <problem>`                                              | Copy a published public problem into a private draft                                                        |
| `problems pull <problem> [--out <dir>]`, `problems push [<dir>] --yes` | Download or replace the bundle (test cases, `subtasks.json`, workspace, checker, interactor)                |
| `problems check [<dir>]`                                               | Run the bundle's reference solutions locally ([Problem Test — CLI](problem-test.md#cli))                    |
| `problems testcases list\|add\|update\|remove\|download`               | Subtasks and test cases; `--subtask`, `--case`, `--input`, `--answer`, `--from <dir>`, `--out`              |
| `problems checker set\|get`, `problems interactor set\|get`            | Judge scripts, in the DOMjudge protocol ([Judge Pipeline — Check](../architecture/JUDGE_PIPELINE.md#check)) |
| `problems advanced get\|set`, `problems advanced scaffold`             | An Advanced draft's digest-pinned images, network, max score and required paths; the image starter ZIP      |
| `problems workspace get\|set`, `problems images upload`                | Starter workspace and statement images                                                                      |

Web-only: Advanced Mode test runs (an accepted one is needed to publish), registry push credentials (rotating them breaks existing `docker login`s and the secret is shown once), converting an existing problem to Advanced (`problems create --advanced` makes a new Advanced draft), reading a single test case (`problems testcases download` returns them all), and ownership transfer. A published problem cannot return to draft, so there is no `unpublish`.

## Acceptance criteria

- Given a teacher's CLI credential, when they create, edit and delete a draft, then each call succeeds and `GET /api/problems/{id}` reflects the edit.
- Given a student or another teacher, when they edit, upload to or read the test cases of someone else's draft, then the API answers `403` or `404` with problem details.
- Given a bundle pushed with `problems push`, when it is pulled, then it holds the same `testcases/`, `workspace/`, `subtasks.json` and judge script entries, and push replaces all of them.
- Given a pulled bundle, then `subtasks.json` lists each subtask in order as `{ "weight", "description", "cases" }`, where `cases` are `testcases/<n>/` numbers in judging order; pushing it restores the subtasks, and a push that lists a case twice, lists a missing case or leaves one out answers `400`.
- Given a bundle without `subtasks.json`, when it is pushed, then all its test cases form one subtask, `Imported`, of weight 1.
- Given a CLI credential, when it asks for the judge program in an exam context, then the API answers `403` `exam_cli_forbidden`.
- Given a CLI credential, when it reads one test case (`GET /api/problems/{id}/testcases/{testcaseId}`, used by the edit page), then the API answers `403` `credential_not_accepted`; the CLI reads test cases through `testcase-archive`.
- Given `GET /api/problems/editable`, then it lists the caller's own and co-edited problems, drafts included, with `status` and `visibility`, and never another author's draft.
- Given an Advanced draft, when its author sets `PUT /api/problems/{id}/advanced-config`, then the same checks as the edit page apply (digest-pinned image references, allowed registry, `t/<namespace>/`, a service image only in service mode) and a failure answers `400`; `GET` returns the config, `verified` (an accepted test run matches it), the allowed registries and the namespace. A published or non-Advanced problem answers `409`, an author without the Advanced permission `403`, and someone without edit access `404` on read and `403` on write.
