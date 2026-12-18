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

No multi-gigabyte Visual Studio, and no MinGW, gcc, or dlltool to install
either. Since v0.1.2 the Windows binary carries no TLS stack at all: HTTPS
goes through Windows' own `curl.exe` (System32, present since Windows 10
1803 and in every Windows 11), local HTTP stays direct. The two versions
before it failed on exactly this minimal profile — v0.1.0 with
`failed to find tool "gcc.exe"` because ring/rustls needs a C compiler,
v0.1.1 with `error calling dlltool 'dlltool.exe'` because the Schannel
binding (raw-dylib) needs MinGW's dlltool. The final linker comes from
rustup's own rust-mingw component, which the minimal profile includes, so
there is nothing to install yourself.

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

If a v0.1.0 or v0.1.1 build failed before, just `git pull` and run
`cargo run --release` again; nothing needs deleting. If the linker itself
is what is missing, run
`rustup toolchain install stable-x86_64-pc-windows-gnu` again — the linker
component is rustup's own.

The curl path, safety-wise: no shell, the URL and keys go in through a
config on stdin (never process arguments, so they do not show in process
lists), `.curlrc` is not read, certificate verification stays on, HTTPS
may not redirect down to HTTP, cross-origin redirects drop key headers,
and the body goes through a per-user temporary file that is deleted right
away. If `curl.exe` is not found, HTTPS stops with a clear message — keys
are not sent through some other program.

The office starts empty. Add employees from the character library (a robot
plus 7 characters, no built-in job descriptions) or upload your own image,
give each a name and your own job description, up to 8 employees. Set up
their brain under Tools → Harness, test the connection, then chat or assign
work.

Moving from mexoffice: copy mexoffice's `data/` folder next to the
nexoffice binary. The `office.json` and `config.json` formats are the same,
and this was tested (mexoffice employees, memory, and notes load in
nexoffice).

## What v0.1.3 includes

v0.1.3 fixes the lag at startup. On the owner's Windows laptop v0.1.2 was
already light and Sharp graphics no longer flickered, but the first
movement still stuttered because every opening job piled into the first
frames: one JavaScript bundle carried the office, the 360 interior, and
both sprite sheets at once; the office waited for the whole chat and
meeting history before appearing; then the first frame baked the floor
plan into two huge tiles and the next frames repainted the office while
baking furniture.

Now the office appears first and the rest follows behind it:

- **The first frame is drawn live and complete**, only the visible area,
  with no baking inside it. The floor plan is baked afterwards as a grid
  of small cells and static furniture piece by piece, in idle slices the
  browser offers, visible and nearest the camera first. The bake scale is
  unchanged: Sharp stays at 2, Sharp DPR and FPS stay, floor-plan detail
  stays. While the visible bake is unfinished, an unchanged office is not
  repainted; movement, dragging, and zoom still render at once, live where
  the bake has not reached.
- **The 360 interior and sprite sheets are their own chunks.** The interior
  is fetched only when a room is focused or opened. The standing sheet
  loads and decodes async alongside the boot data; if it has not landed by
  the first frame, characters are code-drawn briefly and then replaced by
  their real sprites. The walking sheet follows in idle time.
- **Light boot data.** The first frame needs only the profile, employees,
  notes, active tasks, permission cards, and harness status. Chat history,
  files, old meetings, skills, and MCP servers arrive in idle time after
  the office is on screen, or at once when a panel that needs them opens.
  Polling starts only after the full data lands, and a copy of the data
  with the same contents no longer triggers a repaint. The server also
  stops cloning the whole `office.json` once per employee just for chat
  status.
- **Asset caching.** Hashed chunks are cached by the browser forever
  because a new build renames them; the page, entry, and stylesheet
  revalidate by ETag and answer 304 when nothing changed.

Measured on the same Linux VM, before and after, with the same harness.
These are not laptop numbers: the harness canvas is a no-op, so what is
measured is JavaScript work and canvas call counts, not GPU raster, real
WebP decode, React layout, or browser paint. The VM CPU is shared, so the
milliseconds are noisy; the bytes, pixels, and call counts are not.

| Opening | v0.1.2 | v0.1.3 |
|---|---|---|
| JavaScript on the first-frame path | 1,179,480 bytes | 662,995 bytes |
| Compiling that JS in V8 (median of 15) | 25.7 ms | 18.8 ms |
| Data before the office appears, test office with 8 employees, 600 messages, 120 tasks, 30 meetings | 671,251 bytes, 58.7 ms | 30,213 bytes, 3.6 ms |
| Full data for the same test office | 58.7 ms | 22.0 ms |
| First Sharp frame, new canvases | 26.4 million pixels | 1.64 million pixels |
| First frame, canvas calls | 67,103 | 57,137 |
| First 30 frames, frame JS work (median of 5 runs) | 303.1 ms | 39.5 ms |
| First 30 frames, canvas calls | 417,381 | 60,724 |
| Frames that really paint in the first 30 | 16 | 2 |
| Quiet render after warmup, canvas calls | 3,577 | 3,587 |

The first frame still draws the visible office live, so it is not free;
what moved is the floor-plan and furniture bake, the history, and the
chunks nobody needs yet. The idle bake took about 25 slices on that test
office, one floor-plan cell or furniture up to an 8 ms budget per slice.
Whether the lag is really gone on the owner's Windows laptop is still the
final proof; v0.1.3 has not run there yet.

v0.1.2 before it was one fix: the minimal Windows GNU build needs no gcc,
dlltool, MinGW, or Visual Studio, because Schannel/native-tls is gone and
Windows HTTPS goes through Windows' own `curl.exe`. Features and data in
v0.1.3 are the same as v0.1.0.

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

| | mexoffice v0.3.15 (Node) | nexoffice v0.1.3 (Rust) |
|---|---|---|
| What the user runs | Node ≥18 + a 3.2 MB folder | one 4.83 MB binary |
| Runtime to install | Node (the Node binary itself is ~121 MB) | none |
| Start until answering | 105–135 ms | ~7 ms |
| UI | same | same (embedded in the binary) |
| Data | local `data/` JSON | same format, movable |
| Automated checks | 313 | 65 end-to-end + 12 unit tests |

What you actually feel: no Node to install, a much faster start, and one
file to share. How fast employees answer is still up to the provider or
CLI, not the server language — Rust does not make a model reply faster. The
office graphics are still JavaScript in the browser at the same
sharpness; since v0.1.3 only the opening work is staged, as measured
above.

## Not at parity / not yet proven

Honest limits of this v0.1.3:

- **Fewer tests.** `scripts/verify.mjs` runs a clean copy of the binary and
  checks 65 things end to end against local mocks (OpenAI-compatible,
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
- **v0.1.3 has not run on Windows yet.** v0.1.2 has: the owner built and
  ran it on a Windows laptop with the minimal GNU toolchain, Sharp
  graphics did not flicker, and the startup lag he reported from there is
  what this version fixes. For v0.1.3, `cargo tree --target
  x86_64-pc-windows-gnu` is still clean of ring/cc/schannel/native-tls and
  `cargo check` for that target passes from Linux, but that laptop's
  binary and browser have not yet proven the lag is gone. The curl path is
  tested end to end against local mocks with Linux curl, not a real
  Windows `curl.exe`. macOS has not been run at all. Non-Windows platforms
  still use rustls, so Linux/macOS builds still use their toolchain's
  normal C compiler.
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
- `src/public_assets.rs` — the built UI asset manifest: files, cache,
  and ETags. Generated by the UI build; do not edit by hand.
- `public/` — the built UI, embedded into the binary at `cargo build`.
- `ui/` — UI source (React + canvas); `bun scripts/build.mjs` there refreshes
  `public/`.
- `scripts/verify.mjs` — end-to-end checks against local mocks (Node is only
  for this test).

## License

Use it yourself; do not sell it. See [LICENSE](LICENSE).
