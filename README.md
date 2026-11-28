# Frametape

**Frame-linked QA recordings for games and apps.**

![One .ftape aligns frames, input, simulation, telemetry, and profiling. QA marks frame 42 and a coding agent inspects the same frame.](./docs/evidence/recording-streams.svg)

[Try it](#try-it) · [Use it in your project](#use-it-in-your-project) · [Recording format](docs/format.md) · [User guide](docs/usage.md)

## Mark the bug

![Frametape reviewer with a box and arrow marking a rally car’s wheel clipping through a curb on frame 42.](./docs/evidence/readme-game-review.webp)

## Hand off the same frame

![The annotated frame 42 export with its matching events. The front-right tire recorded zero contacts, vehicle speed was 64.8 km/h, and the VehiclePhysics scope took 9.4 ms.](./docs/evidence/readme-agent-handoff.webp)

Share the `.ftape` or [copy a private portal link](docs/usage.md#lan-portal). The agent can inspect the same annotations and events.

```bash
frametape inspect issue.ftape --frame 42
```

## Try it

Save the [browser reviewer](https://raw.githubusercontent.com/api-haus/frametape/main/web/app/frametape.html) and [sample .ftape](https://raw.githubusercontent.com/api-haus/frametape/main/docs/evidence/browser-input.ftape) to disk. Open the HTML and choose **File → Open recording**.

## Use it in your project

**Record an app window on Hyprland.** [Install the CLI](docs/usage.md#install-and-capture), then capture frames and input together.

```bash
frametape windows
frametape record issue.ftape --app your-app-class
# Ctrl+C to finish recording
frametape app issue.ftape
```

**Embed capture for engine data.** [Unreal](unreal/README.md) · [Rust](docs/usage.md#libraries) · [C/C++](include/frametape.h) · [WebGPU](web/README.md)

**Stream during capture.** [Private LAN hub](docs/usage.md#lan-portal) today. Hosted multi-tenant workspaces planned.

[Developer guide](docs/usage.md#development) · [MIT License](LICENSE)
