# rea-container

Run [REA](https://github.com/morluto/rea) (Reverse Engineer Anything, an MCP server for
reverse engineering) inside a hardened rootless Podman container.

Multi-stage build on `node:24.22.1-trixie-slim` (the Node release REA 7.0.0 pins), for linux/amd64 and linux/arm64. Prebuilt upstream
binaries are used wherever they exist (checksums pinned in `SHA256SUMS`); the rest is compiled in
throwaway stages. Everything REA can drive without a commercial license is installed and wired up
through `REA_*` environment variables:

| Purpose | Tools |
|---|---|
| Native decompilation | Ghidra 12.2 headless + JDK 25 (arm64: native decompiler built from source), Kuna 1.1000, Rizin 0.9.1 (static on amd64, built on arm64), GNU objdump, GDB 16 + pwndbg 2026.09.15 |
| Android | JADX headless MCP 0.8.0, Apktool 3.0.3, adb |
| .NET | ILSpy (`ilspycmd`) + .NET 10 runtime |
| JavaScript / web | Wakaru 1.14.0, Chromium, mitmproxy (`mitmdump`) 12.3.1 |
| Firmware | Binwalk 3.1.0 (built from source), unblob 26.6.4 (+ jefferson, ubi_reader), 7-Zip, squashfs-tools, e2fsprogs, lz4, zstd, lzop, cpio, unar, mtd-utils |
| Network / signals | TShark 4.4, sigrok-cli 0.7.2 |
| WebAssembly | WABT 1.0.42 |
| ELF / crashes | pwntools 4.15.0, pyelftools 0.33, Unicorn 2.1.2 |
| Rule matching | YARA 4.5 (bring your own rules; none are bundled) |

Not included: Hopper, IDA and JEB (commercial), Cutter (GUI), Frida, the Ghidra NativeAOT
extension (needs its own build), and REA's desktop-build environments (they need Docker). `rea doctor` reports Hopper, IDA and agent registrations as
missing; that is expected inside the container.

## Install as a plugin (Claude Code and Codex)

Requires [Podman](https://podman.io) (on macOS: `brew install podman && podman machine init --now`).
The plugin runs the published image `ghcr.io/ebirn/rea-container:latest` (amd64 + arm64, about
1.5 GB, pulled on first use; pull it up front with `podman pull ghcr.io/ebirn/rea-container:latest`).

Image tags: `:latest` is the newest [release](https://github.com/ebirn/rea-container/releases),
`:vX.Y.Z` a specific release (e.g. `:v0.3.0`), `:main` the current `main` branch build, and
`:<commit sha>` a single commit. To update after a release, pull `:latest` again.

Claude Code:

    /plugin marketplace add ebirn/rea-container
    /plugin install rea-container@rea-container

Codex:

    codex plugin marketplace add ebirn/rea-container

then install `rea-container` from the Plugins directory.

The agent's working directory is mounted read-only at `/samples` (the bundled skill tells the
agent to use `/samples/...` paths); `/out` is a writable named volume `rea-out`; there is no
network. On Linux with SELinux you may need to label the project directory for the mount.

### Enable it only where you need it

The host starts one container for every agent session with the plugin enabled, whether or not
REA is used, and keeps it until that session exits (about 230 MB each). With several sessions
open, those idle containers add up in the Podman VM. A container is removed when its session
ends; a container that stays belongs to a session that is still open (`ps -ef | grep 'podman run'`
shows the agent process that owns it). Keep the plugin disabled by default and enable it only in
the projects where you reverse engineer, or stop idle servers with `REA_IDLE_TIMEOUT` (see
[Optional settings](#optional-settings)).

Claude Code (and agents built on it, such as Zed's Claude agent):

    claude plugin disable rea-container@rea-container --scope user
    # in each reverse-engineering project:
    claude plugin enable rea-container@rea-container --scope local     # just you (.claude/settings.local.json)
    claude plugin enable rea-container@rea-container --scope project   # whole team (.claude/settings.json)

The project setting overrides the user-level `false`. Codex: set `enabled = false` under
`[plugins."rea-container@rea-container"]` in `~/.codex/config.toml` and turn it on when needed.

### Optional settings

The plugin passes these launch settings into the container when they are set in the
environment that starts the agent (unset means REA's default):

| Variable | Effect |
|---|---|
| `REA_IDLE_TIMEOUT` | Stop the REA server after this long without MCP traffic, e.g. `2h`, `30m` or `900` (seconds). The container then exits. A request that is still running is never cut off. The session shows the `rea` server as failed; reconnect it with `/mcp` in Claude Code. REA's in-memory evidence is lost, so save it first (`reset_investigation` with a `save_path` under `/out`). Unset or `0`: no timeout. |
| `REA_GHIDRA_CHECKPOINT_DIR` | Keep Ghidra analysis between sessions, see below. |
| `REA_MCP_TOOL_FAMILIES` | Advertise only some of REA's 274 tools, e.g. `direct,enhanced,native,artifact,firmware,session`. Saves agent context. The ids are `direct`, `enhanced`, `native`, `artifact`, `managed`, `firmware`, `uefi`, `android`, `pcap`, `flutter`, `frida`, `apktool`, `jeb`, `adb`, `browser`, `electron`, `javascript-runtime`, `application`, `session`. |
| `REA_MCP_TOOL_CATALOG_PROFILE` | `hot-cold` advertises a small tool set first and the rest on demand. Only for clients that reload tools after `notifications/tools/list_changed`. |

Any other `REA_*` setting needs `-e NAME=value` in your own `podman run` command.

#### Keep Ghidra analysis between sessions

By default each session analyses a binary from scratch, and renames and comments end with the
session. With

    export REA_GHIDRA_CHECKPOINT_DIR=/out/ghidra-checkpoints

REA saves the analysed Ghidra Program in the `rea-out` volume and restores it the next time
the same file is opened. The path is inside the container and must be under `/out`. In this
mode Ghidra seeds (`REA_GHIDRA_SEED_FILE` and the seed tools) are refused, and the checkpoints
grow the volume; remove them with `podman volume rm rea-out` when no session is running (this
deletes all REA output).

The containers carry the label `io.github.ebirn.rea-container=mcp`. To list them, or to remove
them all (this also cuts off sessions still using REA):

    podman ps --filter label=io.github.ebirn.rea-container=mcp
    podman rm -f $(podman ps -q --filter label=io.github.ebirn.rea-container=mcp)

## Build


    podman build -t rea-sandbox .

## Run

`./run.sh <rea command>` runs any REA command in the hardened container, e.g.
`./run.sh decompile /samples/app entry --provider ghidra`. By hand:

    podman run -i --rm --network=none --cap-drop=ALL \
      --security-opt no-new-privileges --read-only \
      --tmpfs /tmp:rw,size=1g --tmpfs /home/node:rw,size=512m,mode=1777 \
      -v ./samples:/samples:ro,Z -v ./out:/out:rw,Z rea-sandbox

Put targets in `samples/` (read-only mount); results go to `out/`.

## Use with Claude Code

    claude mcp add rea -- podman run -i --rm --network=none --cap-drop=ALL \
      --security-opt no-new-privileges --read-only \
      --tmpfs /tmp:rw,size=1g --tmpfs /home/node:rw,size=512m,mode=1777 \
      -v "$PWD/samples:/samples:ro,Z" -v "$PWD/out:/out:rw,Z" rea-sandbox

Do not run `npx rea-agents setup` on the host; it would add an unsandboxed copy.

## Limits

- Static analysis only: no process/runtime capture of the targets, no Hopper/IDA (commercial/GUI).
- REA itself is not a sandbox; the container is the isolation layer. Keep `--network=none`.
- On macOS, if `podman build` fails with apt signature errors, the Podman VM clock has drifted
  (`podman machine ssh "sudo date -u -s @$(date +%s)"` or restart the machine).
- Large firmware in Ghidra may need more VM memory: `podman machine set --memory 8192`.

## CI

GitHub Actions builds the image on every push, PR, release tag and weekly, and runs the REA doctor
checks inside the hardened container. Pushes to `main` publish `:main`; pushing a `vX.Y.Z` tag
publishes `:vX.Y.Z` and moves `:latest`.
