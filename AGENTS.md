# FramETape

Work together in the shared main checkout so every session can use work in progress, tools and doctrine immediately. Use a separate worktree only when the owner explicitly requests one for a specific purpose. Coordinate edits, commit only your own paths in small steps and push each commit promptly for remote backup within the project's branch and release rules. When the purpose ends, integrate promptly, check all sessions and preserve local work before retiring the worktree.

MIT recording libraries and local tools. Preserve original channel payloads and explicit
frame mappings. A missing/dropped/repeated image must never masquerade as a captured frame.
No recordings, private project code, credentials or machine-specific paths in public commits.
Run `processqueue cpu cargo test --workspace` and review the diff before committing.
Build private portal releases from `refs/frametape/portal` after matching its receipt to the
running binary. Carry forward live features and smoke-test them alongside the requested changes.
Advance the ref only after the installed build passes the live smoke check.
Use independent capture/channel producers; core bundle/annotation crate has no engine dependency.
Scratch: `.agents/scratch/` (excluded via `.git/info/exclude`). Builds: `target/` (same).
Native playback checks must verify drawable pixels, not only clocks/events. WebKit can report
readiness while a detached video decoder yields transparent canvas snapshots; attach auxiliary
decoders to the document. Serialize native seeks: canceling a JS wait does not cancel GStreamer's seek.
Player instrument: `tools/bench-player/run.py` drives `--example player_bench`; `--play` records continuous
presentation, `--step` paused stepping. A hidden Hyprland workspace delivers no frame callbacks and Xvfb
skips the GPU path: measure under `tools/bench-player/headless-wayland`, compare a reference player there.
`tools/bench-player/browser.py` runs the same workloads against the standalone browser app, or a served take
given its `frametape app --no-open` URL. `decoder_holds` counts pictures playback had to wait for; target 0.
On NVIDIA Wayland WebKit's SHM renderer collapses with window pixels and its GL video sink paints green.
