# nojv

The [NOJV](https://nojv.tw) online judge from your terminal.

```sh
npm install --global @nojv/cli   # Node.js 20.12 or newer
nojv auth login                  # approve this device in the browser
```

## Solve a problem

```sh
nojv todo                                  # what is due
nojv open hw-demo-active/A --language cpp  # statement, samples and starter code in a new folder
cd demo-sliding-window-a
nojv test                                  # run the samples on your machine
nojv submit                                # submit and wait for the verdict
nojv status                                # best score and attempts
```

`nojv test` judges locally with [WASM-OJ](https://github.com/wasm-oj), with the problem's checker or interactor when it has one, or else its comparison options (ignoring case, float tolerance). It needs Node.js 24.18 or newer and Rust: its first run installs the runtime into the cache directory and builds it with `cargo`, which takes a few minutes; install Rust from <https://rustup.rs> first. Your own cases go in `tests/NAME.in` (and `tests/NAME.out`). `nojv open <problem>` on a problem id opens it as practice; `nojv open <assignmentId>/<letter>` (or `nojv open <letter> --assignment <assignmentId>`) makes submissions count for the assignment. `--out <dir>` names the folder. On an Advanced problem, `open` creates the paths the problem requires and `submit` sends them all; Advanced problems have no local `nojv test`.

## Teach a course

Course staff can manage courses, members and announcements (`nojv courses`), assignments (`nojv assignments`), grades, score overrides and feedback (`nojv grades`, `nojv overrides`, `nojv feedback`), rejudges, submissions of an activity (`nojv submissions list --assignment <assignmentId>`), problems (`nojv problems create|update|pull|push|testcases|checker|interactor|advanced`), contests, exams and proctoring, clarifications and plagiarism review. `nojv --help` lists every command and `nojv <command> --help` shows its options.

Checker and interactor scripts follow the DOMjudge validator protocol: exit 42 accepts, exit 43 is a wrong answer, and `teammessage.txt` in the feedback directory is shown to the student. Python scripts get `judge_input`, `judge_answer`, `team_output`, `accept()`, `wrong()` and `judge_log()`. The full contract is in [Judge Pipeline — Check](https://github.com/NOJV-TW/NOJV/blob/main/docs/architecture/JUDGE_PIPELINE.md#check).

Exams and running contests are taken in the browser only. Account security, exam passwords, site administration, submission archive export and Advanced Mode test runs stay on the website.

## Sign-in

| Way                                   | Use                                                    |
| ------------------------------------- | ------------------------------------------------------ |
| `nojv auth login`                     | Opens the site; you approve the device. Lasts 30 days. |
| `nojv auth login --with-token < file` | Stores a token from stdin.                             |
| `NOJV_TOKEN`                          | Uses a token without storing it, for CI and scripts.   |

Credentials are stored in `~/.config/nojv/credentials.json` (`%APPDATA%\nojv` on Windows) with mode 0600, each bound to its server. Remove a lost device under Account → CLI sign-ins.

| Variable               | Effect                                |
| ---------------------- | ------------------------------------- |
| `NOJV_URL`             | Server, default `https://nojv.tw`     |
| `NOJV_TOKEN`           | Credential for this run               |
| `NOJV_PROFILE`         | Credential profile, default `default` |
| `NOJV_CONFIG_DIR`      | Where credentials are stored          |
| `NOJV_NO_UPDATE_CHECK` | Turns off the daily update notice     |

## Scripts and AI assistants

- `--json` prints exactly one JSON document on stdout; messages go to stderr.
- nojv never prompts. Commands that delete data, `problems push` and `exams release` need `--yes`; without it they print what would happen, change nothing and return `"dryRun": true`.
- Only `auth login --with-token` and a file option given `-` (such as `--file -`) read stdin.
- `<problem>` is a problem id or `<assignmentId>/<letter>`; with `--assignment`, `--exam` or `--contest` it may also be the problem's letter or display id. Every option that writes a file or folder is `--out`.
- Times are `YYYY-MM-DD` or `"YYYY-MM-DD HH:MM"` in local time, or ISO 8601 with an offset; a date alone for `--due`, `--ends` or `--closes` means 23:59.
- Exit codes: `0` success, `1` error, `2` invalid input, `3` not signed in or not allowed, `4` rate limited.
- Errors in `--json` mode are `{"error": {"code": "...", "message": "..."}}`.
- [`SKILL.md`](./SKILL.md) teaches an AI coding assistant these rules.

## Calling the HTTP API yourself

nojv is the supported interface. The HTTP API it uses is documented at <https://nojv.tw/docs/api> and you may call it with a CLI sign-in, but it has no compatibility promise: any release can change it. Send `Authorization: Bearer <credential>` and `X-NOJV-Client: <your tool>/<version>`.

## Updating

nojv checks npm once a day and tells you when a release is out. `nojv update` installs it.
