# nexoffice

A local isometric harness office with a **Rust** core: one binary, no Node.
Agent employees with brains, skills, MCP tools, delegation, memory, and
owner-controlled permissions — in a pixel-art office you can walk into.

nexoffice is the Rust version of
[mexoffice](https://github.com/duero003/mexoffice) (the old repo is frozen
at v0.3.15). The office UI is exactly the same — isometric canvas,
characters, 360 interiors, clean chat, Office / Chat / Team / Work / Tools
menus — but the server is rewritten in Rust with the UI embedded in the
binary.

[Versi Bahasa Indonesia](README.md)

## Running it

From the binary (if you have the `nexoffice` / `nexoffice.exe` file):

```sh
./nexoffice
```

Then open <http://127.0.0.1:4173>. No Node, nothing to install. Data lives
in a `data/` folder where you run it.

From source, you need [Rust](https://rustup.rs):

```sh
cargo build --release
./target/release/nexoffice
```

Or just `cargo run --release`. `PORT`, `HOST`, and `NEXOFFICE_DATA_DIR`
can be set through environment variables or a `.env` file (see
`.env.example`).

### Windows without Visual Studio (GNU toolchain)

No multi-gigabyte Visual Studio, and no MinGW/gcc either. Since v0.1.1,
HTTPS on Windows uses Windows' own TLS (Schannel), so the build never
touches a C compiler — v0.1.0 failed here with
`failed to find tool "gcc.exe"` because ring/rustls needs one.

1. Download `rustup-init.exe` from [rustup.rs](https://rustup.rs). If
   SmartScreen warns, click **More info** then **Run anyway** — as long as
   the file came from rustup.rs.
2. At the Visual C++ prerequisites question, choose
   **3) Don't install the prerequisites**, then keep the defaults.
3. In a new terminal, install the GNU toolchain and make it the default:

   ```powershell
   rustup toolchain install stable-x86_64-pc-windows-gnu
   rustup default stable-x86_64-pc-windows-gnu
   ```

4. Get and run nexoffice:

   ```powershell
   git clone https://github.com/duero003/nexoffice
   cd nexoffice
   cargo run --release
   ```

The first build downloads crates and takes a while, once. After that it is
just `cargo run --release` again, or `target\release\nexoffice.exe`
directly. Open <http://127.0.0.1:4173>.

If a v0.1.0 build failed before, just `git pull` and run
`cargo run --release` again; nothing needs deleting.

The office starts empty. Add employees from the character library (a robot
plus 7 characters, no built-in job descriptions) or upload your own image,
give each a name and your own job description, up to 8 employees. Set up
their brain under Tools → Harness, test the connection, then chat or assign
work.

Moving from mexoffice: copy mexoffice's `data/` folder next to the
nexoffice binary. The `office.json` and `config.json` formats are the same,
and this was tested (mexoffice employees, memory, and notes load in
nexoffice).

## What v0.1.1 includes

v0.1.1 is one fix: the Windows build no longer needs a C compiler
(Windows' own Schannel TLS instead of ring/rustls), so the GNU toolchain
without Visual Studio can build it. Features and data are the same as
v0.1.0.

The API contract matches mexoffice v0.3.15, so the features match:

- **Office**: the full isometric floor plan with the back wing (universal
  worship room, gym, swimming pool, rooftop garden), walking characters, a
  day-night cycle following your real clock, room zoom, 360 interiors,
  Automatic/Light/Sharp visuals.
- **12 brain paths**: OpenAI, Anthropic, Gemini, OpenRouter, custom
  provider (OpenAI- or Anthropic-compatible), local Claude Code / Codex /
  OpenCode CLIs, Hermes Agent, OpenClaw, OpenBot, and a generic adapter. An
  office-wide main harness, overridable per employee. Keys stay local in
  `data/config.json` and never go back to the browser. Connected / Untested
  / Not configured / Failed only ever comes from a real test or call for
  that exact configuration.
- **Chat**: direct, groups, and room groups; @mentions must answer,
  relevant responders are capped and cooled down, employees never chat
  among themselves without the owner. Files, images, voice notes with your
  own local transcription command, quoted replies, honest read ticks, tasks
  from chat, notifications.
- **Work**: a task board with per-employee queues, file and terminal tools
  in each workspace, team meetings with minutes and follow-ups, delegation
  between employees capped at depth 2, 4 subtasks per task, 12 per tree, no
  circles and no mutual waiting.
- **Permissions**: ask everything / ask the dangerous / free, office-wide
  or per employee. Critical actions — deleting files, destructive
  commands, leaving the workspace, sending data out, installing, pushing,
  spending money — **always** ask and cannot be switched off, including in
  delegated subtasks.
- **Skills & MCP**: example and custom skills per employee; manual MCP
  servers (stdio and HTTP) plus a catalog of 22 official presets. Tokens
  stay in the local config, dangerous tools still stop at a permission
  card, and OAuth-only presets (Slack) never pretend to connect.
- **Memory**: office, per-employee, and per-group memory, all visible and
  editable by the owner.

## An honest comparison with mexoffice

Measured on the same machine (Linux x86_64, 2026-12-18):

| | mexoffice v0.3.15 (Node) | nexoffice v0.1.1 (Rust) |
|---|---|---|
| What the user runs | Node ≥18 + a 3.2 MB folder | one 4.76 MB binary |
| Runtime to install | Node (the Node binary itself is ~121 MB) | none |
| Start until answering | 105–135 ms | ~7 ms |
| UI | same | same (embedded in the binary) |
| Data | local `data/` JSON | same format, movable |
| Automated checks | 313 | 56 end-to-end + 6 unit tests |

What you actually feel: no Node to install, a much faster start, and one
file to share. How fast employees answer is still up to the provider or
CLI, not the server language — Rust does not make a model reply faster. The
office graphics are still JavaScript in the browser, so lightness and
sharpness are the same as before.

## Not at parity / not yet proven

Honest limits of this v0.1.1:

- **Fewer tests.** `scripts/verify.mjs` runs a clean copy of the binary and
  checks 56 things end to end against local mocks (OpenAI-compatible,
  Anthropic and Gemini providers, CLI, OpenBot, stdio and HTTP MCP, catalog
  presets, permission cards, delegation, meetings, chat, restart).
  mexoffice has 313 checks; edge cases that only exist there have not all
  been retested here.
- **No real accounts tested in the Rust version.** Every brain and MCP path
  is verified against local mocks, not real accounts. In mexoffice OpenCode
  was tested for real; here nothing has been yet.
- **Simpler PDF extraction.** Literal text in PDF streams is read; the hex
  text and complex kerning the Node version handled are not all covered.
  Scanned PDFs are still never made up.
- **The binary has only been run and tested on Linux.** Windows/macOS code
  exists (CLIs via `cmd /C`, per-platform OpenBot folder). For Windows,
  v0.1.1 is proven to compile fully for `x86_64-pc-windows-gnu` with no
  ring/cc/C compiler (that target's `cargo tree` is clean: TLS is Windows'
  own Schannel), but the Windows binary has never been run on a real
  Windows machine — the first build and run on a Windows laptop is still
  the real proof. Non-Windows platforms still use rustls, so Linux/macOS
  builds still use their toolchain's normal C compiler.
- **The HTTP server is small on purpose**: one connection per request, no
  keep-alive, no chunked bodies. Enough for a local browser, not a general
  server.
- **The data folder follows where the binary is run**, not where it sits.
  Run it from your office folder, or set `NEXOFFICE_DATA_DIR`.
- Rebuilding the UI (`ui/`) still needs Bun; users do not, because the
  built UI is embedded.

## Layout

- `src/main.rs` — the whole Rust server: local HTTP, harness, tools and
  permission cards, skills, MCP, task queue, delegation, meetings, chat.
- `src/mcp_catalog.json` — the same 22-preset catalog the UI shows.
- `public/` — the built UI, embedded into the binary at `cargo build`.
- `ui/` — UI source (React + canvas); `bun scripts/build.mjs` there refreshes
  `public/`.
- `scripts/verify.mjs` — end-to-end checks against local mocks (Node is only
  for this test).

## License

Use it yourself; do not sell it. See [LICENSE](LICENSE).
