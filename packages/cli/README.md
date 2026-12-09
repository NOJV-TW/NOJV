# nojv

The [NOJV](https://nojv.tw) online judge from your terminal, and a typed SDK for scripts.

```sh
npm install --global nojv   # Node.js 20.12 or newer
nojv auth login             # approve this device in the browser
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

`nojv test` judges locally with [WASM-OJ](https://github.com/wasm-oj). Its first run installs the runtime into the cache directory and builds it with Rust's `cargo`, which takes a few minutes; install Rust from <https://rustup.rs> first.

## Teach a course

Course staff can manage problems (`nojv problems create|edit|pull|push|testcases|checker`), contests, exams and proctoring, clarifications and plagiarism review. `nojv --help` lists every command and `nojv <command> --help` shows its options.

Exams and running contests are taken in the browser only. Account security, exam passwords and site administration stay on the website.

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
- nojv never prompts. Commands that delete data need `--yes`.
- Exit codes: `0` success, `1` error, `2` invalid input, `3` not signed in or not allowed, `4` rate limited.
- Errors in `--json` mode are `{"error": {"code": "...", "message": "..."}}`.
- [`SKILL.md`](./SKILL.md) teaches an AI coding assistant these rules.

## SDK

```ts
import { createClient, NojvApiError } from "nojv";

const nojv = createClient({ token: process.env.NOJV_TOKEN });
const { items } = await nojv.assignments.list({ status: "open" });
```

Every method is typed from the server's contract. A failed call throws `NojvApiError` with the server's `code`. The HTTP API itself is internal and may change between releases; upgrade the package to keep up.

## Updating

nojv checks npm once a day and tells you when a release is out. `nojv update` installs it.
