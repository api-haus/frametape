<p align="center"><img src="desktop/frametape.svg" width="80" height="80" alt=""></p>
<h1 align="center">Frametape</h1>
<p align="center"><strong>Game QA recordings with frame-linked evidence</strong></p>
<p align="center">
  <a href="#one-file-per-playtest">The recording</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#hand-off-to-an-agent">Agent handoff</a> ·
  <a href="#integrate-capture">Integrations</a> ·
  <a href="docs/usage.md">User guide</a>
</p>

Record a playtest once. A single `.ftape` keeps **gameplay frames, simulation, telemetry, profiling, and QA marks** on the same timeline. Mark the frame where the bug happens and share the recording with a developer or coding agent.

![Frametape reviewer showing an off-road rally game at frame 42, with an annotation pointing to a wheel clipping through a curb](docs/evidence/readme-game-review.webp)

*Rally QA mockup in the Frametape reviewer. Frame 42 links the marked wheel to a physics step, suspension telemetry, and a CPU scope.*

## One file per playtest

| Evidence | What the recording carries |
| --- | --- |
| **Gameplay frames** | Encoded video with explicit source-frame IDs and timestamps. |
| **Simulation** | Physics steps mapped to render frames, plus original recordings such as Box3D `.b3rec` files when supplied by the host. |
| **Telemetry** | Input, state, and custom events such as vehicle speed and suspension travel. |
| **Profiling** | Timed scopes and original profiler traces supplied by the host. |
| **QA annotations** | Arrows, boxes, and notes saved with their source frame or range. |

Configured recorders can **stream video, events, and growing attachments to the private review hub during capture**. When capture ends, the hub validates and publishes one `.ftape` with a link ready to share. The ZIP archive preserves original attachment bytes and identifies missing or repeated pictures in its frame map. [Recording format](docs/format.md) · [Portal setup](docs/usage.md#lan-portal)

<details>
<summary>See the synchronized data for frame 42</summary>

![Frame data dialog over the rally game, showing the physics step, vehicle telemetry, and CPU profile events for source frame 42](docs/evidence/readme-game-frame-data.webp)

At the marked frame, the front-right wheel reports zero contacts and 11 mm of suspension travel at 64.8 km/h. The `VehiclePhysics` scope took 9.4 ms on the game thread.

</details>

## Capture, review, share

1. **Capture a playtest.** Record a game window or embed capture in your game to add engine data.
2. **Mark the moment.** Find the recording in the catalog, step to the source frame, and add an arrow, box, or note. Marks can span a range of frames and save with the recording.
3. **Share the evidence.** Copy the private portal link or hand over the `.ftape` file. A developer or coding agent can inspect the marks and matching events, then export annotated stills.

## Try it

**Record a game window on Linux.** With Rust, FFmpeg and FFprobe installed, run this on Hyprland.

```bash
cargo install --git https://github.com/api-haus/frametape --locked frametape-cli
frametape setup
```

Focus the game. Press **Super+Shift+R** to start, then press it again to stop. Run `frametape app` to open the recording catalog. To add simulation, telemetry, and profiling from your game, use the [engine integrations](#integrate-capture). For permissions and encoder options, see the [capture guide](docs/usage.md#install-and-capture).

**Try annotations in your browser.** Use **Save link as…** on the [standalone reviewer](https://raw.githubusercontent.com/api-haus/frametape/main/web/app/frametape.html) and the [sample recording](https://raw.githubusercontent.com/api-haus/frametape/main/docs/evidence/browser-input.ftape). Open the HTML from disk, then choose **File → Open recording** and select the sample. Step through the take, draw a mark, and use **File → Export annotated copy** to save a shareable file. Review runs on your device. The first open of a recording may fetch the browser codec.

## Hand off to an agent

Open a recording in the private LAN portal and choose **File → Copy link**. Give that link to a coding agent running on the portal machine. The agent can read the manifest, saved annotations, and frame events through the local owner socket. Set `TAKE_URL` to the copied link for the portal commands below.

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

## Integrate capture

| Host | Start here |
| --- | --- |
| Linux desktop | [CLI window capture and input](docs/usage.md#install-and-capture) |
| Rust | [Recording library and channel example](docs/usage.md#libraries) |
| C / C++ and Unreal | [C header](include/frametape.h) and [Unreal plugin](unreal/README.md) |
| WebGPU | [Browser video and input producers](web/README.md) |

[LAN portal setup](docs/usage.md#lan-portal) · [Verification and sample recordings](docs/evidence/README.md) · [Development](docs/usage.md#development) · [MIT License](LICENSE)
