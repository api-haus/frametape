<p align="center"><img src="desktop/frametape.svg" width="80" height="80" alt=""></p>
<h1 align="center">Frametape</h1>
<p align="center"><strong>Frame-accurate bug reports for QA and coding agents</strong></p>
<p align="center">
  <a href="#try-it">Try it</a> ·
  <a href="#hand-off-to-an-agent">Agent handoff</a> ·
  <a href="#integrate-capture">Integrations</a> ·
  <a href="docs/usage.md">User guide</a>
</p>

A screen recording shows the bug. Frametape keeps **what you saw, what you marked, and what the app recorded** on one timeline. QA can flag the exact moment in a shared review catalog and hand a coding agent the recording link to inspect from its terminal.

![Frametape reviewer showing a clipped export menu at frame 42, with a red annotation, recording catalog, and timeline](docs/evidence/readme-review.webp)

*The current reviewer on a synthetic capture. Frame 42 also carries the viewport resize event.*

## Capture, review, share

1. **Capture the bug.** Record a window or embed capture in your app. Video, input, and any profiling, physics, or custom events the host supplies go into one portable `.ftape` file.
2. **Mark the moment.** Find the recording in the catalog, step to the source frame, and add an arrow, box, or note. Marks can span a range of frames and save with the recording.
3. **Share the evidence.** Copy the private portal link or hand over the `.ftape` file. A developer or coding agent can inspect the marks and matching events, then export annotated stills.

## Try it

**Review a sample in your browser.** Use **Save link as…** on the [standalone reviewer](https://raw.githubusercontent.com/api-haus/frametape/main/web/app/frametape.html) and the [sample recording](https://raw.githubusercontent.com/api-haus/frametape/main/docs/evidence/browser-input.ftape). Open the HTML from disk, then choose **File → Open recording** and select the sample. Step through the take, draw a mark, and use **File → Export annotated copy** to save a shareable file. Review runs on your device. The first open of a recording may fetch the browser codec.

**Record your own window on Linux.** With Rust, FFmpeg and FFprobe installed, run this on Hyprland.

```bash
cargo install --git https://github.com/api-haus/frametape --locked frametape-cli
frametape setup
```

Focus the app you want to capture. Press **Super+Shift+R** to start, then press it again to stop. Run `frametape app` to open the recording catalog. See the [capture guide](docs/usage.md#install-and-capture) for permissions, window selection, and encoder options.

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

Each `.ftape` uses standard ZIP, JSON, and JSONL, preserves original attachments, and explicitly identifies missing or repeated pictures. See the [format specification](docs/format.md).

## Integrate capture

| Host | Start here |
| --- | --- |
| Linux desktop | [CLI window capture and input](docs/usage.md#install-and-capture) |
| Rust | [Recording library and channel example](docs/usage.md#libraries) |
| C / C++ and Unreal | [C header](include/frametape.h) and [Unreal plugin](unreal/README.md) |
| WebGPU | [Browser video and input producers](web/README.md) |

[LAN portal setup](docs/usage.md#lan-portal) · [Verification and sample recordings](docs/evidence/README.md) · [Development](docs/usage.md#development) · [MIT License](LICENSE)
