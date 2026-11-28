---
name: frametape
description: Investigate a QA issue from a Frametape .ftape file or a shared Frametape portal link. Find the marked source frames and inspect the matching images, inputs and engine events.
---

# Review a Frametape recording

Use the Frametape CLI on the supplied file. Start with the annotations to find the marked source-frame IDs and any inclusive ranges.

```bash
frametape inspect issue.ftape --annotations
```

For a portal link, run the CLI on the portal host with access to its owner socket. Read the take and fetch a local copy when you need images.

```bash
frametape inspect-link "$TAKE_URL"
frametape inspect-link "$TAKE_URL" --frame 42
frametape fetch "$TAKE_URL" issue.ftape
```

Choose frames from the marks or the user's question. Replace 42 in the examples with those source-frame IDs. Export into a fresh scratch directory.

```bash
frametape inspect issue.ftape --frame 42
frametape export issue.ftape evidence/ --frames 42
```

Open the exported PNG and match it to the frame entry in `evidence/manifest.json`. A missing image or a picture reused from another frame cannot establish what was rendered on the selected source frame. Use the frame mapping in the export to tell them apart.

Report the source-frame ID, what the image shows, and the event values that bear on the issue. Use those observations to guide code investigation. Keep private recordings, links, and exports local.
