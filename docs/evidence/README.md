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
| Annotation app | Real trusted browser input: box, ellipse, arrow, brush, text, move, undo/redo, range 0–6, save, step and source-paced playback | App take and screenshot |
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

The LAN portal runs reviewer revision `5630f0b`. It includes the input and annotation changes
from `4278463` and the early Space fix from `c5dc4e7`. The installed release served the matching
pane module and answered HTTPS sign-in. All 12 workspace tests passed at the reviewer revision.

### Controls

- Press **Space** after selecting a take. A press during preparation starts playback when the
  player is ready. The video surface suppresses browser text selection.
- Use the arrows below the drawing tools or **Ctrl+Z** and **Ctrl+Shift+Z** for annotation
  undo and redo. Use **Command** in place of **Ctrl** on Mac. The arrows also accept Pencil taps.
- Catalog rows show **Fresh** or **Annotated** based on saved marks. **Frame data** opens the
  on-demand view for channels and synchronized events.
- Drag the sidebar or timeline divider to resize its pane. A small chevron tab hides or restores
  each pane. A focused divider also accepts arrow keys for resizing and **Enter** to toggle.
  Sizes and visibility persist in the browser across recordings and reloads.

### Verification and reproduction

Use two disposable copies of the existing synthetic app take for server-backed browser checks.
The standalone HTML can open the same files directly. Keep QA artifacts in the ignored scratch
directory and use the browser's input path for clicks, keys and drags.

```bash
mkdir -p .agents/scratch/reviewer-fixtures
cp docs/evidence/app-qa.ftape .agents/scratch/reviewer-fixtures/first.ftape
cp docs/evidence/app-qa.ftape .agents/scratch/reviewer-fixtures/second.ftape
frametape app .agents/scratch/reviewer-fixtures --browser
```

| Check | Acceptance condition | Observed evidence |
| --- | --- | --- |
| Cold open | Delay the review response by 500 ms. Select the first row and press Space while the catalog still has focus. Verify drawable pixels and advancing playback. Repeat on the next row and on a direct take link. | Before the fix, the early key went to the catalog and the player stayed paused. After the fix, it played without a click inside the viewer. A check that waited for video readiness missed the original failure. |
| History and badges | Draw, undo and redo using shortcuts and buttons. Verify the saved marks and the row badge after autosave. | Chromium keyboard and simulated Pencil clicks restored the expected marks. The badge changed between Fresh and Annotated. |
| Stylus sampling | Supply coalesced pen events and attempt a second touch stroke during pen contact. | Chromium persisted all six points in the probe stroke and ignored the palm input. Physical iPad 120 Hz remains unverified. Barrel double-tap and squeeze are native Apple APIs. |
| Pane controls | Drag the sidebar across the player frame and grow the timeline using touch. Collapse and reopen both panes. Reload and switch takes, then scrub and draw. | Chromium passed server and standalone checks at desktop, tablet and narrow sizes. The live portal also passed collapse and reveal on the first recording. |

The first sidebar drag probe lost its move events when the pointer crossed into the player iframe
before pointer capture took effect. The shared pane control listens in its owning document, and
the catalog suspends iframe hit-testing for the sidebar drag. The expanded and collapsed captures
below use the same viewport and synthetic take.

Local CDP probes and receipts remain in `.agents/scratch/review-usability`,
`.agents/scratch/review-space`, and `.agents/scratch/review-panes`. The last directory contains
`qa.py`, `server-final.log`, `standalone-final.log`, `workspace-final.log`, and `live.log`.

## Reproduce inspection

```bash
frametape inspect docs/evidence/unreal-video.ftape --frames
frametape inspect docs/evidence/browser-input.ftape --events
frametape inspect docs/evidence/box3d.ftape
frametape export docs/evidence/app-qa.ftape app-frames --frames 0,5,15
```

## Related Documentation

- [Aggregate results](results.json)
- [Unreal take](unreal-video.ftape)
- [Browser take](browser-input.ftape)
- [Physics take](box3d.ftape)
- [App take](app-qa.ftape)
- [Annotated app screenshot](app-annotated.png)
- [Reviewer with expanded panes](reviewer-panes-expanded.png)
- [Reviewer with collapsed panes](reviewer-panes-collapsed.png)
- [Missing-frame screenshot](missing-frame.png)
- [Stale-save screenshot](stale-save.png)
- [Narrow view](narrow-view.png)
- [Recording format](../format.md)
