---
name: mobile-agent-testers
allowed-tools:
  - Bash
description: Use when the user wants to set up or run AI exploratory testers from pierridotite/mobile-agent-testers on an iOS app or a public website - persona-driven Claude agents on an iOS Simulator or a mobile browser, run through GitHub Actions, optionally on the user's own Mac as a self-hosted runner. Also use to diagnose such a run (app crashes on launch, setup.sh stops at the token prompt, AXe will not install). Not for deterministic tests or screenshot regression.
---

# Mobile agent testers

[pierridotite/mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) is a template repository. One
workflow builds an app, gives one simulator, emulator or mobile browser to each persona, lets a headless Claude Code
agent use it like a new user, and returns encrypted reports with screenshots.

These notes come from a setup of upstream commit `c402b90` on an Apple Silicon Mac with Xcode 27.2. Check the current
upstream files before relying on a step. Parts marked **not verified** were read from the scripts, not run.

## Boundaries

- Claude credentials, repository tokens and the results private key belong to the user. You never read, print, store or
  ask for any of them, and you never open `~/.mobile-agent-testers/`.
- Creating a repository, registering a runner and starting a paid run are outward-facing: do them only when asked.
- Point testers only at apps and sites the user owns. A tester reads text the app shows and can be steered by it.
- A tester report is a lead, not a verdict. Open the screenshots before turning a finding into a fix.

## Where it runs

| Way                                                      | Cost and limits                                          |
| -------------------------------------------------------- | -------------------------------------------------------- |
| Public repository, GitHub runners (upstream default)     | Free runners. Logs and run inputs are public             |
| Private repository, GitHub runners                       | macOS minutes count 10x                                  |
| Private repository, the user's Mac as self-hosted runner | No Actions minutes for Mac jobs. Needs the changes below |

Never attach a self-hosted runner to a public repository: a pull request from outside could run code on the Mac. Model
usage is billed in every case, to a Claude subscription token or an API key.

## Self-hosted Mac (iOS only)

Needs `gh` (signed in), `openssl`, `claude`, Xcode with an iOS Simulator runtime, AXe, and CocoaPods when the app uses
pods. Android was not set up and is **not verified** on a Mac.

1. Create the repository and clone it:
   `gh repo create <owner>/<testers> --private --template pierridotite/mobile-agent-testers --clone`
2. In `.github/workflows/agent-testers.yml`:
   - `plan`, `build-ios`, `ios`: `runs-on: [self-hosted, macOS]`.
   - Remove `sudo xcode-select` steps; a runner service cannot answer a password prompt.
   - `ios` tools step: install AXe only when missing, Pillow in a venv under `$RUNNER_TEMP` (append its `bin` to
     `$GITHUB_PATH`), and drop the global `npm install` of Claude Code.
   - Remove the iOS host-blocking step and set the `block_hosts` default to `""`. The step needs `sudo`, and the agent
     script aborts when a listed host is reachable. **Test traffic then reaches production analytics**: use a build
     with analytics off.
   - `ios` agent step env: `CLAUDE_CONFIG_DIR: ${{ runner.temp }}/claude-config`, so the tester does not load the
     user's own instructions, plugins and hooks.
   - Add an `if: always()` step that shuts down and deletes `$UDID`.
   - Set the `android_personas` default to `none`.
3. Delete the template's other workflows: they run on push and spend the private repository's minutes.
4. Commit and push.
5. Register the runner in its own directory from the
   [actions/runner](https://github.com/actions/runner/releases) release (check the asset digest), then
   `./config.sh --url https://github.com/<owner>/<testers> --token <registration token>` and
   `./svc.sh install && ./svc.sh start`. Get the token inline with
   `gh api -X POST repos/<owner>/<testers>/actions/runners/registration-token -q .token`; do not print it.
6. The user runs `./setup.sh` in a real terminal. It asks for the Claude credential interactively, so Claude Code's `!`
   prefix stops at that prompt. It creates the results key pair, sets the secrets and pushes the public key. A rerun is
   safe.

To remove the runner: `./svc.sh stop && ./svc.sh uninstall`, then `./config.sh remove`. The Mac must be awake to take
jobs.

If `brew install cameroncooke/axe/axe` fails on outdated Command Line Tools, update them, or install the release
archive the formula points to: check the formula's `sha256`, extract to its own directory, codesign as the formula
does, and put a wrapper for `axe` on the runner's `PATH`.

## Run

```bash
gh workflow run agent-testers.yml                # demo app, default personas
gh run watch
bash scripts/collect.sh <run id>                 # decrypts into runs/<run id>/
python3 scripts/dashboard.py runs/<run id>       # local dashboard
```

Read `runs/<run id>/SUMMARY.md`. A green run means the testers finished, not that the app passed.

### Website

Only a public URL, no build. **Not verified.** The `web` job stays on a GitHub Linux runner, so `localhost` is
unreachable, a private repository spends Linux minutes, and `block_hosts` works there.

```bash
gh workflow run agent-testers.yml -f android_personas=none -f ios_personas=none \
  -f web_personas=tom -f web_url=https://example.com -f block_hosts="<analytics hosts>"
```

### Your own app

Before the run, adapt `AGENT_BRIEF.md` (what to check, what is out of scope) and the goals in `personas.json`.

A prebuilt Simulator `.app` on the self-hosted Mac needs no repository token (**not verified**):

```bash
gh workflow run agent-testers.yml -f ios_build=true -f ios_app_path=<absolute path to App.app> -f app_id=<bundle id>
```

`ios_build=true` is a command that does nothing, so the build job only packages the `.app` at that path.

To let the workflow build from source, pass `-f source_repo=<owner/repo> -f app_dir=<dir> -f app_id=<id>` (**not
verified**). For a private repository the user stores a read-only token for that one repository as `SOURCE_REPO_TOKEN`.
The automatic build runs `npm ci`, so a pnpm workspace needs its own `ios_build` and `ios_app_path`.

## Known failures

| Symptom                                     | Cause and fix                                                                                                                                                                                                                                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demo app "Tiny Todo" closes on every launch | On iOS 27 an app built with the iOS 27 SDK must use the UIScene lifecycle; the demo (Expo 54) does not. The crash report names `NoSceneLifecycleAdoption`. Test your own app, or try an iOS 26 runtime (**not verified**). None of the planted bugs can be found until the app launches |
| Your app closes on every launch             | Read `~/Library/Logs/DiagnosticReports/<App>-*.ips` before blaming the testers                                                                                                                                                                                                          |
| `setup.sh` ends at "Choose 1 or 2"          | No interactive input. Run it in a real terminal                                                                                                                                                                                                                                         |
| Run billed to the API, not the subscription | The secret is `ANTHROPIC_API_KEY`. Replace it with `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`                                                                                                                                                                                  |
