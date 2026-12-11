<p align="center">
  <a href="https://nojv.tw"><img src="https://raw.githubusercontent.com/NOJV-TW/NOJV/main/assets/logo/nojv-logo-512.png" width="88" height="88" alt="NOJV"></a>
</p>

<h1 align="center">nojv</h1>

<p align="center">
  The <a href="https://nojv.tw">NOJV</a> online judge from your terminal.<br>
  Open a problem, judge it on your machine, submit it and read the verdict.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nojv/cli"><img src="https://img.shields.io/npm/v/@nojv/cli?color=1d8c9c" alt="npm version"></a>
  <img src="https://img.shields.io/node/v/@nojv/cli?color=1d8c9c" alt="Node.js version">
  <a href="https://github.com/NOJV-TW/NOJV/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/@nojv/cli?color=1d8c9c" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://nojv.tw">nojv.tw</a> ·
  <a href="https://github.com/NOJV-TW/NOJV/tree/main/packages/cli">Source</a> ·
  <a href="https://github.com/NOJV-TW/NOJV/releases">Releases</a> ·
  <a href="https://github.com/NOJV-TW/NOJV/issues">Issues</a>
</p>

## Install

```sh
npm install --global @nojv/cli   # Node.js 20.12 or newer
nojv auth login                  # approve this device in the browser
```

`nojv auth login` prints a code and the `https://nojv.tw/device` link, and opens it when run in a terminal; approving the device there needs your two-factor method. The sign-in lasts 30 days.

## Solve a problem

```sh
nojv todo                                   # what is due
nojv open hw-demo-active/A --language cpp   # new folder with statement,
cd demo-sliding-window-a                    #   samples and starter code
nojv test                                   # judge the samples locally
nojv submit                                 # submit, wait for the verdict
nojv status                                 # best score and attempts
```

`nojv test` judges on your machine, the same way the server does:

```text
Running 2 cases...
#  CASE      VERDICT  TIME  MEMORY
1  sample 1  AC       0 ms  8.1 MB
2  sample 2  AC       0 ms  8.1 MB

main.cpp: accepted (2/2 passed)
```

- **Open.** A problem id opens it as practice. `<assignmentId>/<letter>`, or `<letter> --assignment <assignmentId>`, makes submissions count for the assignment. `--out <dir>` names the folder.
- **Test.** Uses [WASM-OJ](https://github.com/wasm-oj) with the problem's checker or interactor when it has one, or else its comparison options (ignoring case, float tolerance). Add your own cases as `tests/NAME.in` and `tests/NAME.out`.
- **Submit.** Sends the workspace and waits for the server's verdict. On an Advanced problem it sends every path the problem requires; Advanced problems have no local `nojv test`.

`nojv test` needs Node.js 24.18 or newer and Rust. Its first run installs the judge runtime into the cache directory and builds it with `cargo`, which takes a few minutes, so install Rust from <https://rustup.rs> first.

Languages: C, C++, Go, Java, JavaScript, Python, Rust and TypeScript.

## Commands

| For                | Commands                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Everyone           | `todo`, `open`, `test`, `submit`, `status`, `submissions`, `problems`, `contests`, `notifications`, `posts`, `comments`       |
| Course staff       | `courses` (members, announcements, analytics), `assignments`, `grades`, `overrides`, `feedback`, `rejudges`, `clarifications` |
| Exam staff         | `exams`: create, roster, network rules, proctoring, IP resets, session release, results                                       |
| Problem authors    | `problems`: create, pull and push, test cases, checker, interactor, local `check`, reference solutions, publish               |
| Contest organisers | `contests`: create, problems, scoreboard, publish; `clarifications` answers                                                   |
| Plagiarism review  | `plagiarism`: run, pairs, side-by-side compare, flag                                                                          |

`nojv --help` lists every command, `nojv <command> --help` shows its options, and a group name alone (`nojv courses members`) lists that group.

## Teach a course

Course staff run the same commands with an activity: `nojv submissions list --assignment <assignmentId>` lists every submission of an assignment, `nojv grades --out grades.csv` exports the gradebook, and `nojv problems pull` / `nojv problems push` keep a problem's test cases, checker and starter workspace in a folder you can version.

Checker and interactor scripts follow the DOMjudge validator protocol: exit 42 accepts, exit 43 is a wrong answer, and `teammessage.txt` in the feedback directory is shown to the student. Python scripts get `judge_input`, `judge_answer`, `team_output`, `accept()`, `wrong()` and `judge_log()`. The full contract is in [Judge Pipeline — Check](https://github.com/NOJV-TW/NOJV/blob/main/docs/architecture/JUDGE_PIPELINE.md#check).

Some things stay on the website: taking an exam or a running contest, exam passwords, account security, site administration, exporting a submission archive and Advanced Mode test runs.

## Sign-in

| Way                                   | Use                                                    |
| ------------------------------------- | ------------------------------------------------------ |
| `nojv auth login`                     | Opens the site; you approve the device. Lasts 30 days. |
| `nojv auth login --with-token < file` | Stores a token from stdin.                             |
| `NOJV_TOKEN`                          | Uses a token without storing it, for CI and scripts.   |

Credentials are stored in `~/.config/nojv/credentials.json` (`%APPDATA%\nojv` on Windows) with mode 0600, each bound to its server. Remove a lost device under Account → CLI sign-ins.

| Variable                   | Effect                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `NOJV_URL`                 | Server, default `https://nojv.tw`                                                                                                   |
| `NOJV_TOKEN`               | Credential for this run                                                                                                             |
| `NOJV_PROFILE`             | Credential profile, default `default`                                                                                               |
| `NOJV_CONFIG_DIR`          | Where credentials are stored                                                                                                        |
| `NOJV_NO_UPDATE_CHECK`     | Turns off the daily update notice                                                                                                   |
| `NOJV_CACHE_DIR`           | Where the local judge runtime and the update-check stamp are kept, default `~/.cache/nojv` (`%LOCALAPPDATA%\nojv\cache` on Windows) |
| `NOJV_WASM_OJ_RUNTIME_DIR` | A folder with prebuilt `wasm-oj-compiler` and `wasm-oj-runner`, so `nojv test` skips building them                                  |

## Scripts and AI assistants

- `--json` prints exactly one JSON document on stdout; messages go to stderr. `--help` is always plain text.
- nojv never prompts. Commands that delete data, `problems push` and `exams release` need `--yes`; without it they print what would happen, change nothing and return `"dryRun": true`.
- Only `auth login --with-token` and a file option given `-` (such as `--file -`) read stdin.
- `<problem>` is a problem id or `<assignmentId>/<letter>`; with `--assignment`, `--exam` or `--contest` it may also be the problem's letter or display id. Every option that writes a file or folder is `--out`.
- Times are `YYYY-MM-DD` or `"YYYY-MM-DD HH:MM"` in local time, or ISO 8601 with an offset; a date alone for `--due`, `--ends` or `--closes` means 23:59.
- Errors in `--json` mode are `{"error": {"code": "...", "message": "..."}}`.
- [`SKILL.md`](https://github.com/NOJV-TW/NOJV/blob/main/packages/cli/SKILL.md), included in the package, teaches an AI coding assistant these rules.

| Exit code | Meaning                      |
| --------- | ---------------------------- |
| `0`       | Success                      |
| `1`       | Error                        |
| `2`       | Invalid input                |
| `3`       | Not signed in or not allowed |
| `4`       | Rate limited                 |

## Calling the HTTP API yourself

nojv is the supported interface. The HTTP API it uses is documented at <https://nojv.tw/docs/api> and you may call it with a CLI sign-in, but it has no compatibility promise: any release can change it. Send `Authorization: Bearer <credential>` and `X-NOJV-Client: <your tool>/<version>`.

## Updating

nojv checks npm once a day and tells you when a release is out. `nojv update` installs it. Each version matches a NOJV server release; the [release notes](https://github.com/NOJV-TW/NOJV/releases) list what changed.

## License

[MIT](https://github.com/NOJV-TW/NOJV/blob/main/LICENSE). Source: [`packages/cli`](https://github.com/NOJV-TW/NOJV/tree/main/packages/cli) in the NOJV repository.
