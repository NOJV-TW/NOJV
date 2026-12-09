---
name: nojv
description: Use the nojv CLI to work with the NOJV online judge — read problems and assignments, write and test solutions locally, submit and read verdicts, and (for course staff) manage problems, contests, exams and grading. Use whenever a task mentions NOJV, nojv.tw, a NOJV assignment or problem, or a `.nojv/` workspace folder.
---

# nojv

`nojv` is the command-line interface to the NOJV online judge. Run it with `--json` and parse stdout.

## Rules

- Always pass `--json`. stdout is one JSON document; stderr is for humans.
- Check the exit code: `0` ok, `1` error, `2` invalid input (fix the command), `3` not signed in or not allowed, `4` rate limited (wait and retry).
- On failure, stdout is `{"error": {"code", "message"}}`. Branch on `code`, not on the message.
- Never guess ids. List first (`nojv courses list`, `nojv assignments list`, `nojv problems list`), then use the ids returned.
- Commands that delete data need `--yes`. Without it they print what would happen and change nothing. Only add `--yes` when the user asked for the deletion.
- `nojv <command> --help` describes every option.

## Things you must not do

- Do not try to take an exam or join a running contest through nojv. The server refuses (`exam_cli_forbidden`, `contest_cli_forbidden`); tell the user to use the browser.
- Do not ask for or handle the user's password. If `nojv auth whoami` exits `3`, ask the user to run `nojv auth login` themselves.

## Solving a problem

```sh
nojv todo --json                                   # due work
nojv open <assignmentId>/<letter> --language cpp   # or: nojv open <problemId>
cd <folder printed by open>
# edit the source file named in .nojv/workspace.json ("sourceFile")
nojv test --json      # local judge on the samples and tests/*.in; exit 0 only if all pass
nojv submit --json    # waits for the verdict; result.status is the verdict
nojv status --json
```

- `README.md` in the folder holds the statement; `samples/N.in` and `samples/N.out` are the examples.
- Add your own cases as `tests/NAME.in` (and optionally `tests/NAME.out`).
- `nojv submit` exits `0` whatever the verdict; read `result.status` (`accepted`, `wrong_answer`, `compile_error`, ...) and `result.result.score`.
- `submit_cooldown` (exit 4) means the user must wait; the JSON includes `retryAfterSec`.
- Only submit when the user wants a submission: every submission counts toward attempts and limits.

## Course staff

Problems: `nojv problems create|edit|publish|pull|push|testcases|checker|interactor|workspace|images`, `nojv problems check <dir>` to run reference solutions locally, and `nojv problems reference <problem> <file> --language <lang>` to submit the reference solution that publishing requires. Contests: `nojv contests ...`. Exams: `nojv exams ...` (no exam passwords from the CLI). Questions: `nojv clarifications ...`. Similarity: `nojv plagiarism ...`.
