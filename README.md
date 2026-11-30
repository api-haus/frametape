# Frametape

**Frame-linked QA recordings for games and apps.**

[![Frametape reviewer showing Raycat quarry frame 115 beside CPU encoding timings and the take’s cadence chart.](./docs/evidence/quarry-performance.webp)](./docs/evidence/quarry-performance.webp)

[Install](#install-frametape) · [Agent skill](#add-the-agent-skill) · [Integrate](#use-it-in-your-project) · [Recording format](docs/format.md)

![One .ftape aligns frames, input, simulation, telemetry, and profiling. QA marks frame 42 and a coding agent inspects the same frame.](./docs/evidence/recording-streams.svg)

## Install Frametape

**Linux CLI** · [Build and capture requirements](docs/usage.md#install-and-capture)

```bash
cargo install --git https://github.com/api-haus/frametape --locked frametape-cli
```

**Try it in a browser** · Save the [reviewer](https://raw.githubusercontent.com/api-haus/frametape/main/web/app/frametape.html) and [sample recording](https://raw.githubusercontent.com/api-haus/frametape/main/docs/evidence/browser-input.ftape). Open the HTML, then choose **File → Open recording**.

## Add the agent skill

Run in your project for Codex or Claude Code. [View skill](skills/frametape/SKILL.md)

```bash
npx skills add api-haus/frametape --skill frametape -a codex -a claude-code
```

> Use the Frametape skill on `issue.ftape`. Inspect CPU graph recording at source frame 115 and compare it with the adjacent frames.

## Inspect a frame

Select a frame on the Performance cadence chart to inspect its timings and any picture captured for that frame.
In this Raycat quarry take, frame 115 has a 33.31 ms source interval. The host callback
thread used 17.66 ms of CPU time, and raster attachment encoding took 14.81 ms elapsed.

## Hand off the same frame

[![Frame 115 timing detail showing the 33.31 ms source interval, 17.66 ms on the CPU host callback thread, and 14.81 ms elapsed for raster attachment encoding.](./docs/evidence/quarry-frame-115-cpu.webp)](./docs/evidence/quarry-frame-115-cpu.webp)

Give your agent the `.ftape` or a [private portal link](docs/usage.md#lan-portal) with the source frame number.
The take keeps the picture, timings and nearby frames together for inspection.

## Use it in your project

**Record an app window on Hyprland.** Capture frames and input together.

```bash
frametape windows
frametape record issue.ftape --app your-app-class
# Ctrl+C to finish recording
frametape app issue.ftape
```

**Embed capture for engine data.** [Unreal](unreal/README.md) · [Rust](docs/usage.md#libraries) · [C/C++](include/frametape.h) · [WebGPU](web/README.md)

**Stream during capture.** [Private LAN hub](docs/usage.md#lan-portal) today. Hosted multi-tenant workspaces planned.

[Developer guide](docs/usage.md#development) · [MIT License](LICENSE)
