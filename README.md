<p align="center"><img src="desktop/frametape.svg" width="80" height="80" alt=""></p>
<h1 align="center">Frametape</h1>
<p align="center"><strong>Game QA recordings with frame-linked evidence</strong></p>
<p align="center">
  <a href="#one-recording-multiple-streams">The recording</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#use-it-in-your-project">Integration</a> ·
  <a href="#hand-off-to-an-agent">Agent handoff</a> ·
  <a href="docs/usage.md">User guide</a>
</p>

Record a playtest once. A single `.ftape` keeps **gameplay frames, input, simulation, telemetry, profiling, and QA marks** on the same timeline. Mark the frame where the bug happens and share the recording with a developer or coding agent.

![Frametape reviewer showing an off-road rally game at frame 42, with an annotation pointing to a wheel clipping through a curb](docs/evidence/readme-game-review.webp)

*Rally QA mockup in the Frametape reviewer. Frame 42 links the marked wheel to a physics step, suspension telemetry, and a CPU scope.*

## One recording, multiple streams

[![An app or game feeds one Frametape archive. Video, input, simulation, telemetry, and profiling share a timeline. QA marks frame 42 and the coding agent inspects that same frame.](docs/evidence/recording-streams.svg)](docs/evidence/recording-streams.svg)

Each `.ftape` contains a **source-frame map**, timestamped channel events, and original attachments such as video, simulation recordings, and profiler traces. Frame IDs connect notes and events to the right picture. The map identifies missing and repeated pictures, and timestamps align independently sampled events. [Recording format](docs/format.md)

Configured recorders can **stream video, frame and event records, and growing attachments to the private review hub during capture**. The hub validates and publishes one shareable `.ftape` when the take closes. The archive keeps original payloads in standard ZIP, JSON, and JSONL. [Portal setup](docs/usage.md#lan-portal)

## Try it

**Review a sample in your browser.** Save the [standalone reviewer](https://raw.githubusercontent.com/api-haus/frametape/main/web/app/frametape.html) and the [sample recording](https://raw.githubusercontent.com/api-haus/frametape/main/docs/evidence/browser-input.ftape) to disk. Open the HTML, choose **File → Open recording**, and add a mark. The browser autosaves the draft. Use **File → Export .ftape** to share an annotated copy. The first open may fetch the browser codec.

## Use it in your project

### Record an existing app

On Linux with Hyprland, capture a game, editor, or other app window without changing its code. One `.ftape` holds the window’s rendered frames and raw input events on a shared clock. Install the CLI with Rust, FFmpeg, and FFprobe available. [Capture requirements and permissions](docs/usage.md#install-and-capture)

```bash
cargo install --git https://github.com/api-haus/frametape --locked frametape-cli
frametape windows
frametape record issue.ftape --app your-app-class
```

Use the window class listed by `frametape windows`. Press **Ctrl+C** to finish the recording, then run `frametape app issue.ftape`. Step to the bug, add an arrow, box, or note, and give the annotated file to a teammate or coding agent. Edits autosave. For repeat captures, `frametape setup` enables the **Super+Shift+R** toggle for the foreground window.

### Add engine data

Give each rendered frame a source-frame ID and a monotonic timestamp. Register a channel for each data stream and emit events with that frame ID or a timestamp on the same clock. Attach existing simulation and profiler files in their original formats. Finish the take to write one `.ftape`.

| Host | Integration |
| --- | --- |
| **Unreal** | Install the plugin and call `Start` and `Stop` around a take. Call `Frame` on each render and add engine data through `Event` and `Attach`. [Unreal plugin and examples](unreal/README.md) |
| **Rust or C/C++** | Use `TapeWriter` or the C ABI to register channels, write frame and event records, and attach native payloads. Rust recorders can use `create_recording` and `stream_member` to stream to a configured hub. [Rust example](docs/usage.md#libraries) · [C header](include/frametape.h) |
| **WebGPU** | Give the video producer the rendered texture, collect input and custom events, then package them with the browser bundle writer. [Browser producers](web/README.md) |

## Hand off to an agent

Open a recording in the private LAN portal and choose **File → Copy link**. Give that link to a coding agent running on the portal machine. The agent can read the manifest, saved annotations, and frame events through the local owner socket. Set `TAKE_URL` to the copied link for the portal commands below.

> Inspect frame 42. The front-right wheel clips through the curb. Check its physics and profiling events.

```bash
frametape inspect-link "$TAKE_URL"
frametape inspect-link "$TAKE_URL" --frame 42

frametape inspect issue.ftape --annotations
frametape inspect issue.ftape --frame 42
frametape export issue.ftape packet/ --frames 42
```

The export contains a marked-up PNG and a JSON manifest with source timing and matching channel events. The agent can read the issue in context before touching the code.

## A review hub for your recordings

| Available now | Planned |
| --- | --- |
| Local folder catalog, native and browser review, and a private LAN portal for collecting recordings and sharing links. The portal uses passkey sign-in for reviewers and a local socket for agents. | A hosted, multi-tenant portal with separate team workspaces, so teams can collect and review recordings without running their own LAN service. |

[LAN portal setup](docs/usage.md#lan-portal) · [Verification and sample recordings](docs/evidence/README.md) · [Development](docs/usage.md#development) · [MIT License](LICENSE)
