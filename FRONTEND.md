# Rootbox frontend

A React + Vite workspace that connects to the Rootbox backend by default. See [the backend guide](backend/README.md) to configure and verify the live pipeline. The supplied project proposal remains in `README.md` on your Desktop and in `PROJECT_BRIEF.md` in this source package.

## Run locally

Requires Node.js 20.19+ or 22.12+ and npm.

```sh
cd ~/Desktop/Rootbox
npm install
npm run dev
```

Open the URL printed by Vite. The frontend uses http://127.0.0.1:8000 by default. Set `VITE_ROOTBOX_API_URL` for a different backend or `VITE_ROOTBOX_DEMO=1` to open the standalone demo explicitly. Dependencies have already been installed in the delivered Desktop project.

```sh
npm test
npm run build
npm run preview
```

## Demo behavior

- Upload: drag and drop multiple files or use the keyboard-accessible browse button. Each file progresses from queued to processing to done or failed. Files over 100 MB are rejected individually; empty files fail with an explanation.
- Burst: add 300 sample files. Capacity scales between 1 and 8 workers according to backlog. Some demo jobs fail once so retry can be demonstrated.
- Results: search names, types, tags, and extracted text. Combine type and tag filters, click column headings to sort, and paginate large batches. Click a file to inspect its metadata and text preview.
- Dashboard: observed queue history, worker capacity and utilization, completed files in the last 60 seconds, and mean queue wait for the last 300 started jobs. Pause/resume and autoscaling controls share state with Upload.
- Terms of Service and Privacy Policy are reachable from the footer.

This is an in-memory demonstration. Refreshing clears the session. No selected file is uploaded to a server. TXT, MD, CSV, and JSON files up to 1 MB have their text read locally. PDF, image, Office, archive, and larger text files use metadata only. IBM Plex fonts are bundled locally.

## Structure

```text
src/
  api/index.js          UI-facing adapter, asynchronous methods and subscriptions
  api/mockPipeline.js   Timer-driven queue, workers, retries, metrics, event history
  api/model.js          File types, classification, search, input preparation
  components/           Shared controls, file details, skeletons, SVG chart
  pages/                Upload, Results, Dashboard, legal pages
  App.jsx               Shared state subscription, hash routes, app shell
  styles.css            Typography, primitives, and responsive base styles
  layout.css            Workspace layout and page controls
tests/pipeline.test.js   Behavior and edge-case regression tests
```

## Connecting AWS later

Keep screens unchanged and replace `src/api/index.js`. Retain these methods:

```js
getSnapshot() // cached, immutable { files, metrics, history, events, paused, autoscale }
subscribe(listener) // return unsubscribe()
load() // Promise<snapshot>
upload(files) // Promise<{ added, rejected }>
burst(count) // Promise<files>, demo-only action
retry(id) // Promise<void>
pause(boolean)
autoscale(boolean)
stop()
```

An AWS adapter can request S3 presigned upload URLs, transfer files, then submit metadata to the ingestion API. Use polling, SSE, or WebSocket updates to publish immutable snapshots through `subscribe`. Workers should supply real tags, extracted text, status, failure messages, and timestamps. The demo does not include authentication or any AWS credentials.

## Verification

Twelve tests cover completion/classification, scaling up and down, fixed capacity, pause/resume, delayed callbacks during pause, transient failure retry, input size limits, empty files, combined search filters, full supported text content, immutable snapshots, and completion/failure events. The production build passes.

Browser checks verified rendering, skeleton loading, the 300-file burst and 8-worker scaling, pause, combined results filters, file details, retries, Terms, and Privacy. Browser file-chooser automation stalled, and the mobile viewport override was unavailable; those browser-specific checks remain manual.
