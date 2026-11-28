# Frametape

**Frame-linked QA recordings for games and apps.**

![One .ftape aligns frames, input, simulation, telemetry, and profiling. QA marks frame 42 and a coding agent inspects the same frame.](./docs/evidence/recording-streams.svg)

[Install](#install-frametape) · [Agent skill](#add-the-agent-skill) · [Integrate](#use-it-in-your-project) · [Recording format](docs/format.md)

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

> Use the Frametape skill on `issue.ftape`. Check what happened to the wheel at the marked frame.

## Mark the bug

![Frametape reviewer with a box and arrow marking a rally car’s wheel clipping through a curb on frame 42.](./docs/evidence/readme-game-review.webp)

## Hand off the same frame

![At frame 42 the marked front-right wheel overlaps the curb. The close-up shows where it happened, and the event for that frame reports zero tire contacts.](./docs/evidence/readme-agent-handoff.webp)

Give your agent the `.ftape` or a [private portal link](docs/usage.md#lan-portal).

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
