---
name: nojv
description: Use the nojv CLI to work with the NOJV online judge — read problems and assignments, write and test solutions locally, submit and read verdicts, and (for course staff) manage problems, contests, exams and grading. Use whenever a task mentions NOJV, nojv.tw, a NOJV assignment or problem, or a `.nojv/` workspace folder.
---

# nojv

`nojv` is the command-line interface to the NOJV online judge. Run it with `--json` and parse stdout.

## Rules

- Always pass `--json`. stdout is one JSON document; stderr is for humans. `--help` prints plain text even with `--json`.
- Check the exit code: `0` ok, `1` error, `2` invalid input (fix the command), `3` not signed in or not allowed, `4` rate limited (wait and retry).
- On failure, stdout is `{"error": {"code", "message"}}`. Branch on `code`, not on the message.
- `<problem>` is a problem id or `<assignmentId>/<letter>`; next to `--assignment`, `--exam` or `--contest` it may be the letter or display id. Files and folders are written with `--out`.
- Never guess ids. List first (`nojv courses list`, `nojv assignments list`, `nojv problems list`), then use the ids returned.
- Commands that delete data, `problems push` and `exams release` need `--yes`. Without it they change nothing and return the would-be result with `"dryRun": true`. Only add `--yes` when the user asked for that change.
- No command reads stdin except `auth login --with-token` and a file option given `-` (`--file -`, `--body-file -`, `--comment-file -`).
- Pass times as `YYYY-MM-DD`, `"YYYY-MM-DD HH:MM"` (the user's local time) or ISO 8601 with an offset. A date alone means 00:00, or 23:59 for `--due`, `--ends` and `--closes`.
- `nojv <command> --help` describes every option; `nojv <group>` (for example `nojv courses members`) lists a group's commands.
- Codes worth handling: `no_workspace` (run `nojv open` first), `workspace_invalid`, `file_missing`, `network_error` (server unreachable), `node_too_old` (local judging needs Node.js 24.18; use `nojv submit`), `invalid_usage`.

## Things you must not do

- Do not try to take an exam or join a running contest through nojv. The server refuses (`exam_cli_forbidden`, `contest_cli_forbidden`); tell the user to use the browser.
- Do not ask for or handle the user's password. If `nojv auth whoami` exits `3`, ask the user to run `nojv auth login` themselves.

## Solving a problem

```sh
nojv todo --json                                   # due work
nojv open <assignmentId>/<letter> --language cpp   # or: nojv open <problem> (practice, counts for nothing)
cd <folder printed by open>
# edit the source file named in .nojv/workspace.json ("sourceFile")
nojv test --json      # local judge on the samples and tests/*.in; exit 0 only if all pass
nojv submit --json    # waits for the verdict; result.status is the verdict
nojv status --json
```

- `README.md` in the folder holds the statement; `samples/N.in` and `samples/N.out` are the examples.
- Add your own cases as `tests/NAME.in` (and optionally `tests/NAME.out`). `nojv test` uses the problem's checker or interactor, or on a standard problem its comparison options (case, float tolerance), as the server does.
- Advanced problems: `nojv open` creates the required paths (`requiredPaths` in `.nojv/workspace.json`); fill them and `nojv submit`. `nojv test` refuses them (`advanced_test_web_only`).
- `nojv submit` exits `0` whatever the verdict; read `result.status` (`accepted`, `wrong_answer`, `compile_error`, ...) and `result.result.score`.
- `submit_cooldown` (exit 4) means the user must wait; the JSON includes `retryAfterSec`.
- Only submit when the user wants a submission: every submission counts toward attempts and limits.

## Course staff

- Courses: `nojv courses create|copy|update|archive|delete`, `nojv courses members list|add|role|rename|remove`, `nojv courses announcements list|create|update|delete`, `nojv courses analytics`, `nojv courses problems list|add|remove`. Promoting a member to teacher is web-only.
- Assignments: `nojv assignments create|update|problems|extend|publish|unpublish|delete|matrix`. Give problems as repeated `--problem <problem>[:<points>]` (default 100) and languages as `--languages c,cpp`; publishing needs languages.
- Grading: `nojv grades [--course <courseId>] [--out <file>]`, `nojv overrides list|set|clear`, `nojv feedback list|set|clear` with `--assignment <assignmentId>` or `--exam <examId>`, a username and a problem letter. `overrides set --score` is on the problem's raw scale (0 to its maximum), not assignment points.
- Submissions of an activity: `nojv submissions list (--assignment <assignmentId> | --exam <examId> | --contest <contestId>) [--problem <problem>] [--user <text>] [--page <n>]`; read one with `nojv submissions source <submissionId> [--out <dir>]`. Rejudges: `nojv rejudges start|list|watch|cancel`.
- Problems: `nojv problems list --mine`, `nojv problems create|update|delete|publish|fork`, `nojv problems pull <problem> --out <dir>` and `nojv problems push <dir> --yes` (the bundle, with `subtasks.json`), `nojv problems testcases|checker|interactor|workspace|images ...` (`testcases add --from <dir>` reads NAME.in/NAME.out pairs), `nojv problems advanced get|set|scaffold`, `nojv problems check <dir>` to run reference solutions locally, and `nojv problems reference <problem> <file>` to submit the reference solution that publishing requires.
- Checkers and interactors follow the DOMjudge validator protocol: exit 42 accepts, 43 is a wrong answer, `teammessage.txt` in the feedback directory reaches the student; Python scripts get `judge_input`, `judge_answer`, `team_output`, `accept()`, `wrong()` and `judge_log()`. Contract: <https://github.com/NOJV-TW/NOJV/blob/main/docs/architecture/JUDGE_PIPELINE.md#check>.
- Assignments, contests and exams change their problem list only with `nojv assignments|contests|exams problems <assignmentId|contestId|examId> --problem ...`, which replaces the whole list; without `--problem` it shows it. Contests: `--problem <problem>[:<points>]`, points (at least 1) only with `--scoring weighted_count`. Exams: `--problem <problem>:<points>`; no exam passwords from the CLI. Questions: `nojv clarifications ...`. Similarity: `nojv plagiarism ...`.
