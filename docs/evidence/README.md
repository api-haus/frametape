# Recording and annotation checks

Synthetic recordings in this folder are safe to inspect and redistribute under the
project's MIT license. Actual desktop footage and raw desktop input stay private.

## Observed checks

| Surface | Observed result | Evidence |
| --- | --- | --- |
| Desktop | HEVC NVENC, 3840×2160 px, 4:4:4; 79 source frames, 72 encoded pictures over 3.010 s; 85 input events from 34 evdev devices; 0 lost input packets | Aggregate results |
| Native Unreal | 8 source frames and 8 matching encoded pictures at configured 30 fps; HEVC Rext/yuv444p; captions checked on frames 0, 3 and 7; process exit 0 | Unreal take |
| Browser | Real keyboard/pointer/text input, confirmed WebCodecs pictures and one ZIP bundle | Browser take |
| Box3D | Real C++ producer: 60 render frames, 120 physics steps, 10,301 original recording bytes; independent Rust consumer retained bytes | Physics take |
| Annotation app | Browser input exercised boxes, ellipses, arrows, brushes, text, transforms, undo and redo, an annotation range of frames 0–6, autosave, frame stepping and source-paced playback | App take, captures and reviewer checks |
| Missing image | Repeated source frame remains blank with explicit notice; prior picture hidden | Missing-frame screenshot |
| Concurrent save | Stale editor receives conflict; current archive preserved and authored draft retained | Stale-save screenshot |
| Catalog | Name sorting, no-match search and narrow 640×900 px controls exercised; malformed annotations disable only their row while two valid recordings remain available | Narrow view and HTTP check |
| Storage | Original attachment roundtrip; corrupt extraction never publishes partial output; checked edit rejects stale base; recovery retains pending channels without claiming complete video | Workspace tests |
| RGB lossless | Actual FFmpeg encode/decode preserves RGB samples, including odd-size padding | Codec integration test |

Desktop requested 30 fps; the observed capture did not deliver every requested picture.
Null mappings preserve the gaps. This is a functional capture receipt, not a throughput
benchmark or a claim of constant-rate delivery.

Native video input was explicitly disabled in the eight-frame check. The desktop and
browser checks exercise their separate input producers. AMD, Windows and macOS runtime
capture remain unverified; Linux/NVIDIA is the exercised hardware path.

## Reviewer usability

The portal release at `e16f276` includes the frame outliner, separate Properties inspector,
and resizable Elements pane. CI passed for that revision, and the deployment check matched the
running binary and served assets to the release. Live Chromium rendered video and exercised the
pane. The visual style tiles at `eb47a37` passed local server and standalone checks.

### Controls

- Press **Space** after selecting a take. A press during preparation starts playback when the
  player is ready. First, Previous, Play/Pause, Next and Last share one control group.
  The video surface suppresses browser text selection.
- Use the arrows below the drawing tools or **Ctrl+Z** and **Ctrl+Shift+Z** for annotation
  undo and redo. Use **Command** in place of **Ctrl** on Mac. The arrows also accept Pencil taps.
- The catalog defaults to newest capture first. Rows show **New**, **Opened**, or **Annotated**.
  Opened history is stored in the current browser. Saved marks take precedence over that history.
- **View** contains **Refresh recordings**. **File** contains export and the
  available file, sharing and account actions. On the portal, **Ctrl+C** or **Command+C** copies
  the open recording's link. Text selections and text fields keep their normal copy behavior.
- The passkey button has a 52 CSS px minimum height, 17 CSS px label, and 20 CSS px key icon
  to the left of the label. Hover, press, and keyboard focus each have visible feedback.
- Drag the sidebar or timeline divider to resize its pane. A small chevron tab hides or restores
  each pane. A focused divider also accepts arrow keys for resizing and **Enter** to toggle.
  Manual pane preferences persist in the browser. Opening a recording on a narrow screen
  collapses the library for that view. The tab reopens it at its preferred width.
- **Elements** lists marks on the current frame. Pick a row to edit the mark in **Properties**.
  Resize or collapse Elements with its divider and chevron. In portrait it docks below the video,
  with its own saved height. Arrowheads, width presets, stroke pattern, and fill use visual tiles
  where applicable. **Dotted**, **Dashed**, and **Solid** appear in that order. New marks use
  Solid. Arrow keys move within a focused tile group.
- Select **Transform** and pick a mark. Use the box handles, drag a value label, or type in its
  field. The link between **W** and **H** locks proportions. Each drag commits one undo step.
- Tap the active **Pen** again or use **Width** for line size. With a hover-capable stylus, pinch
  with two fingers while hovering to change the width. **Text** opens a field for typing or
  iPadOS Scribble. Existing ink strokes stay as ink.

### Verification and reproduction

Use two disposable copies of the synthetic app take for server-backed browser checks.
Open the browser take in the standalone app for the layout comparison and playback instrument.
Use browser input for clicks, keys and drags. Keep temporary profiles and probe logs in the
ignored scratch directory.

```bash
mkdir -p .agents/scratch/reviewer-fixtures
cp docs/evidence/app-qa.ftape .agents/scratch/reviewer-fixtures/first.ftape
cp docs/evidence/app-qa.ftape .agents/scratch/reviewer-fixtures/second.ftape
frametape app .agents/scratch/reviewer-fixtures --browser
CHROME=google-chrome tools/bench-player/browser.py play docs/evidence/browser-input.ftape .agents/scratch/reviewer-playback
```

| Check | Acceptance condition | Observed evidence |
| --- | --- | --- |
| Cold open | Delay the review response by 500 ms. Select the first row and press Space while the catalog still has focus. Verify drawable pixels and advancing playback. Repeat on the next row and on a direct take link. | Before the fix, the early key went to the catalog and the player stayed paused. After the fix, it played without a click inside the viewer. A check that waited for video readiness missed the original failure. |
| History and badges | Use recordings whose capture and edit dates sort in opposite orders. Open one from the list and another by URL. Draw, save, undo and save again. | Portal and standalone Chromium showed the newest capture first. New changed to Opened on review and survived reload. Saving marks changed the row to Annotated, and clearing them restored Opened. |
| Copy link | Open a portal take. Copy from the editor and catalog by keyboard and from File. Select text in search and use the ordinary copy shortcut. | Chromium copied the matching take URL using both modifiers and the File action. Search copied the selected text. Copy still worked in the installed editor when a second open failed while the first iframe was loading. |
| Passkey button | Open the portal signed out. After the key appears, check the computed button height, label size, and icon alignment. Hover, press and move away before releasing, then use Tab to reach the button on a fresh load. | Live Chromium at 1180 and 320 CSS px verified a one-line 17 CSS px label, 52 CSS px button, key on the left, hover and press feedback, and a visible Tab focus ring. |
| Stylus sampling | Supply coalesced pen events and attempt a second touch stroke during pen contact. | Chromium persisted all six points in the probe stroke and ignored the palm input. Physical iPad 120 Hz remains unverified. Barrel double-tap and squeeze are native Apple APIs. |
| Pane controls | Drag the sidebar across the player frame and grow the timeline using touch. Collapse and reopen both panes. Reload and switch takes, then scrub and draw. | Chromium passed server and standalone checks at desktop, tablet and narrow sizes. The live portal also passed collapse and reveal on the first recording. |
| Pen width | Change a preset and simulate Pencil hover with a two-finger pinch. Draw a stroke with the new width. | The server and standalone Chromium probes verified the size picker and hover gesture. The server saved a stroke with the adjusted width. |
| Transform | Move, rotate and resize a mark. Scrub a label with mouse, touch or pen, cancel a preview, and undo a completed drag in one step. Reopen the take and check export. | The server and standalone Chromium probes passed. The server reopened the authored transform and the CLI export rendered transformed pixels. |
| Menus and player | Open File and View by mouse, keyboard and touch. Verify Escape, click through to the frame, play or step with every button, and export through File. | Both browser hosts exported readable archives. The live smoke confirmed the menu closed when the reviewer received the playback click. The standalone playback instrument reached its completion marker. |

The sidebar drag and numeric scrubs listen for movement in their owning document. A native
popover only sees dismissal events in its own document, so the reviewer iframe also forwards
pointer and Escape dismissal to the catalog. The reviewer autosaves committed edits. For a
persistence check, wait for **Saved in recording** or reopen the take and check the authored mark.

The server-backed reviewer retained marks across a slow write, an immediate recording switch,
reopening the same take, and undo. Linux WebKit drew the game frame and saved a new mark when the
window closed before the autosave timer fired. The standalone reviewer drew the sample frame
and exported the new mark. These checks exercised the black opalescent theme on the same
review surfaces. Native Windows and macOS close behavior remains unverified.

The desktop captures compare `768a516` and `00bd2ee` at 1440×840 CSS px with device scale 1.
Both use the standalone HTML, frame 0 of the synthetic browser take, and a box drawn from
(30%, 48%) to (65%, 70%) and rotated 20°. The earlier capture shows the action tiles and separate
transport buttons. The later capture shows File and View, a grouped player, and the Transform
fields arranged as position, linked size and rotation. The 430×790 CSS px server capture shows
File above the touch playback layout.

The passkey captures compare `54ebffc` and `a54468f` using the live signed-out page at
1180×820 CSS px with device scale 1. The shared toolbar styles had set the label to
10 CSS px and the button to 36 CSS px. The updated page overrides those sizes for the
passkey button. At 320 CSS px, 12 CSS px of horizontal padding on each side wrapped the
label. Reducing that padding to 6 CSS px kept the label on one line in Chromium. The
320×620 CSS px capture shows the result. Apple and Carbon guided touch sizing and feedback.

Physical iPad Pencil input, Scribble, sustained 120 Hz sampling, and the updated button on
iPad Safari remain unverified. The web reviewer receives stylus pointer events. Apple Pencil
barrel double-tap and squeeze are native Apple APIs.

### Elements and stroke styles

The desktop and touch captures show `eb47a37` in Chromium at 1440×833 and 430×800 CSS px,
with device scale 1 and frame 0 of the synthetic browser take. The desktop capture at
`6bcc1c4` uses the same frame and viewport and shows the earlier Pattern menu and fill checkbox.
The pane width and selected mark differ between the desktop captures.

1. Open a disposable copy of the browser take with the local server. Repeat with
   `web/app/frametape.html`. Confirm visible video, then draw a box and a horizontal arrow
   on frame 0. Select both marks in turn using Elements and the canvas.
2. Set the box to a 10 px dashed stroke, enable fill, and set opacity to 55%. Give the arrow
   a 6 px dotted stroke and a triangle at its start. Verify the default Solid tile before
   switching, check arrow-key selection and undo, and tap the tiles at portrait width.
   Resize, collapse, and reopen the pane.
3. Wait for autosave and reopen each take. Confirm the box remains dashed and the arrow remains
   dotted. Export the standalone recording copy. From the server copy, export frame 0 as PNG
   and check distinct dots and gaps along the shaft against the untouched frame.

Both Chromium reviewers passed these checks. The CLI frame export preserved distinct dots
and gaps, and all 12 workspace tests passed. The local CDP plan and probe are in
`.agents/scratch/pattern-order`. Rebuild the standalone model with `tools/build-web` whenever
the annotation format changes, since the WebAssembly model serializes saved annotations.

The local CDP scripts and test receipts sit under `.agents/scratch/menubar`,
`.agents/scratch/transform-ux`, `.agents/scratch/editor-tools`, `.agents/scratch/library-status`,
and `.agents/scratch/passkey-sizing`. Use the checked-in standalone playback instrument after
changing how a recording opens or how transport is mounted. It drives file selection and waits
for the recorded playback completion marker.

### Performance review

The owner accepted the raised button treatment in the Performance prototype. Action buttons use
a lighter neutral face, a plain rim, a 2 CSS px corner radius, and a 4 CSS px base. Pressing
moves the face 3 CSS px within a fixed hit area. Selected buttons sit inset. Keyboard focus
has its own outline, and disabled buttons lose the raised base. A bright top bevel read as
a colored tag. A shallow lower edge gave too little separation from the neighboring fields.

The portal release at `d01e0e2` and the standalone reviewer include Performance. The view
keeps the picture and transport on screen while moving from whole-take cadence to a selected
range, source frame, thread, or GPU pass. Timeline steps between captured pictures. Performance
steps by source frame so timing remains reachable when a picture is missing. GPU timestamps use
their own clock, and duration-only rows show the recorded costs. Repeated pass labels retain
their occurrence in frame detail.

The isolated portal and standalone Chromium walkthroughs exercised a brushed range, ranking
drilldowns, source stepping, a held picture, a timestamped GPU pass, and a duration-only take.
Producer profiling reports corroborated the cadence and timing readings. The button probe
checked raised and pressed states, a click at the top edge, focus, selection, and disabled
controls. The native Xvfb capture showed an incomplete window. The offscreen Wayland player
instrument confirmed matching drawable pixels on the captured and held frames in WebKit.

GitHub CI passed formatting and locked workspace tests on `d01e0e2`. For the portal release,
the running executable and served Performance module matched the frozen build. The owner
socket returned the review view and filtered GPU events for an existing take. Live HTTPS
reached the passkey sign-in screen.

For another Performance review, pair a take with picture and timing gaps with an older
duration-only take. Compare range totals with the producer's profiler report. Seek to a
pictured spike, step to a GPU-observed frame, and verify drawable pixels, picture provenance,
and the pass clock. Rebuild the standalone bundle and check both review paths. Keep the
offscreen diagnostic, private fixtures, and release receipts in local scratch. Before a portal
restart, pin the build and CI verdict to the same commit and retain the previous executable for
rollback. After the restart, verify the running executable, served module, and a real timing
response through the owner socket.

### Span folding

The frame inspector previews up to ten spans at a time. Runs of four or more can fold in
place, with **Small passes** showing the count, per-pass duration range, and combined time.
Shorter runs stay inline. Expanded labels indent and GPU timing bars share the same scale.

A pane deployment based on public main dropped folding from the private portal. Release
`f4c890a` restored it on top of the live gesture revision `93dec8b`. The running binary and
served assets matched the frozen build, and locked workspace tests passed. The live Chromium
walkthrough verified the dock handle, chart zoom and reset, a drawable frame, and one unfold
from ten preview rows to the full 52 encoding rows. Owner Safari QA remains open.

### Take details

**Take details** opens from the transport and stays open through source-frame stepping.
The reviewer reads device and recording context from the manifest and encoded picture size
from the original video stream. Raycat frame telemetry supplies the render output texture
extent. That take lacks internal resolution, render scale, and adaptive settings. New Wayland
output recordings can report the initial display mode alongside the captured buffer size.

Private portal release `88bf17d` carries Take details on top of `f4c890a`. The locked workspace
gate passed 12 tests. Isolated Chromium covered desktop, narrow touch, sparse metadata, and an
unsampled frame between distinct output sizes. Live Chromium verified the chart zoom, dock
handle, span unfolding, and a drawable held picture with telemetry for source frame 4.
The running executable, served assets and original-video dimensions matched the release.
Owner Safari QA and live Wayland display-mode capture verification remain open.

For a later review, pair the original stream probe with the manifest and the selected source
frame event. Step across a held picture and a telemetry gap. Repeat the timing and gesture
smoke after installation and keep the live artifact receipt separate from owner acceptance.

### Timeline gestures and compact pane controls

Commits `697fe38` and `c292734` add in-app zoom and pan to the Performance chart and
annotation timeline. Zoom preserves the selected profiler range. Desktop and touch-emulated
Chromium kept browser scale at 1× and sought source frames on a 2,360-frame take. The owner's
first iPadOS Safari test reached the previous portal build, which returned 404 for both gesture
modules. Release `93dec8b` installed the gesture changes.

Commit `1d6b8d7` puts docked actions into the existing Recordings, Elements, Properties,
Timeline, and Performance rows. Picture uses a corner overlay. Floating panes keep draggable
titles. The owner accepted the compact layout in the session.

Release `bd5d88d` carries these changes on top of `88bf17d`. In Chromium at 1440, 1024,
390, and 320 CSS px, the compact controls remained reachable. At 390 CSS px the Performance
actions shared the tab row. The walkthrough also verified drag, redock, Escape, keyboard focus,
and drawable playback. The live executable and served modules matched the release. Live
Chromium checked chart zoom and reset, Take details, a drawable held picture, and span
unfolding from ten preview rows to 52 encoding rows.
The workspace suite passed before the final pointer-capture correction, which passed the
frozen release build and browser walkthrough.

Chromium sometimes dropped pointer capture with the mouse button still held. The input trace
showed the document still receiving moves. Docked controls stay attached through the drag,
and document-owned drags continue while those events arrive.

![Compact reviewer at 390 CSS px with pane controls in the Performance tab row](reviewer-compact-controls-phone.webp)

For owner QA, reload the portal in iPadOS Safari. Pinch over the picture and confirm the page
stays at the same scale. Pinch and pan over Performance and Timeline, then tap a visible sample.
Drag an inline handle out and redock it. Physical Safari verification on this revision remains
open. Disk I/O interrupted standalone regeneration and the final workspace rerun for the
compact revision.

## GitHub README rally example

The README at `129d3a4` opens with one embedded SVG. Install and agent setup follow, then the
reviewer and frame export. The rally example uses synthetic footage. The annotated still and
the zero-contact event in the handoff both came from the export for source frame 42.

![Frametape diagram comparison showing the original geometric outlines and the final charcoal sketches of a rally still, QA pencil, and magnifier](readme-charcoal-comparison.webp)

The comparison renders `567becb` and `129d3a4` with Chrome 154 at 922 CSS px image width and
device scale 1. Displacement alone left small breaks in otherwise geometric outlines. Adding
grain to the strokes and redrawing the silhouettes, arrows, and folded page gave the accepted
charcoal look on the dark palette.

The visual check for that revision rendered the SVG as the first image in a GitHub-flavored
Markdown preview at 1250 and 390 CSS px and checked label readability and page fit.

```bash
npx skills add api-haus/frametape --list
```

The skill was also installed into scratch copies of the Codex and Claude Code skill folders.
The CLI exported the annotated rally frame and its matching events.
GitHub CI passed formatting and locked workspace tests on `129d3a4`.

## Reproduce inspection

```bash
frametape inspect docs/evidence/unreal-video.ftape --frames
frametape inspect docs/evidence/browser-input.ftape --events
frametape inspect docs/evidence/box3d.ftape
frametape export docs/evidence/app-qa.ftape app-frames --frames 0,5,15
```

## Related Documentation

- [Private portal QA delivery](../delivery.md)
- [CI for the Performance release](https://github.com/api-haus/frametape/actions/runs/46322721899)
- [Aggregate results](results.json)
- [Unreal take](unreal-video.ftape)
- [Browser take](browser-input.ftape)
- [Physics take](box3d.ftape)
- [App take](app-qa.ftape)
- [Annotated app screenshot](app-annotated.png)
- [Reviewer with expanded panes](reviewer-panes-expanded.png)
- [Reviewer with collapsed panes](reviewer-panes-collapsed.png)
- [Desktop reviewer before the layout changes](reviewer-controls-before.png)
- [Desktop reviewer with the menus and grouped player](reviewer-controls-after.png)
- [Touch reviewer with the File menu open](reviewer-controls-phone.png)
- [Desktop Elements and visual style tiles](reviewer-elements.png)
- [Portrait Elements and visual style tiles](reviewer-elements-touch.png)
- [Excalidraw property control reference](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/actions/actionProperties.tsx)
- [CI for the portal Elements release](https://github.com/api-haus/frametape/actions/runs/46203315266)
- [Recording states in the portal](reviewer-recording-states.png)
- [Passkey button before resizing](passkey-button-before.png)
- [Passkey button after resizing](passkey-button-after.png)
- [Passkey button at 320 CSS px](passkey-button-narrow.png)
- [Apple button guidelines](https://developer.apple.com/design/human-interface-guidelines/buttons)
- [Carbon button specifications](https://www.carbondesignsystem.com/building-blocks/core/components/button/specifications)
- [Standalone playback instrument](../../tools/bench-player/browser.py)
- [Project README](../../README.md)
- [Recording diagram source](recording-streams.svg)
- [Historical rally reviewer screenshot](readme-game-review.webp)
- [Historical rally handoff screenshot](readme-agent-handoff.webp)
- [Frametape agent skill](../../skills/frametape/SKILL.md)
- [CI for the published README and reviewer changes](https://github.com/api-haus/frametape/actions/runs/46205005207)
- [Photoshop Free Transform reference](https://helpx.adobe.com/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/transform-images-shapes-and-paths.html)
- [Missing-frame screenshot](missing-frame.png)
- [Stale-save screenshot](stale-save.png)
- [Narrow view](narrow-view.png)
- [Recording format](../format.md)
