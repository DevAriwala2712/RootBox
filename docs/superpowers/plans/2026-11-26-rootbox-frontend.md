# Rootbox Frontend Implementation Plan

> **For agentic workers:** Implement inline using executing-plans. Track checks below.

**Goal:** Build the three requested screens, a realistic local pipeline, and working legal pages.

**Architecture:** React and Vite with plain CSS. A replaceable API adapter owns observable in-memory pipeline state; screens share snapshots. Hash routes work with static hosting.

**Tech Stack:** React, Vite, IBM Plex Sans and Mono, native SVG charts, node:test.

**Spec:** User's supplied frontend brief and PROJECT_BRIEF.md.

## Global Constraints

Warm #faf9f7 background; one muted slate blue accent; grayscale status dots and labels; 2px to 4px radii; hairline borders; no shadows, gradients, emoji, em dashes, icon libraries, or component libraries. Dense tables with readable labels. Keyboard access and visible focus. No real backend or cloud deployment.

## Design

Fixed left navigation and a compact workspace header. Upload is the default route, with a functional drop zone, sample burst control, progress summary, paginated queue, and a narrow pipeline summary. Results has text search, combined tag/type filters, sorting, pagination, and file detail inspection. Dashboard uses thin unfilled SVG time series, worker slots, measured metrics, and event history. Terms and privacy describe this browser-local demonstration accurately.

## Review Focus

- Large batches: paginate and cap rows, keep queue responsive at 300 files.
- Empty and invalid files: show actionable failures, support retry, reject files over 100 MB.
- Combined filters: search metadata and extracted text while preserving selected type and tag.
- Navigation and pause: pipeline remains shared across routes; pause stops progress without losing jobs.
- Keyboard and narrow screens: labeled inputs, native controls, focus visibility, horizontally scrollable tables, responsive navigation.

## Task 1: Mock pipeline and API contract

Files: src/api/model.js, src/api/mockPipeline.js, src/api/index.js, tests/pipeline.test.js.

Interface: createPipeline(options) returns getSnapshot(), subscribe(listener), start(), stop(), enqueue(files), retry(id), setPaused(bool), setAutoscale(bool). api exposes load(), upload(files), burst(count), retry(id), pause(bool), autoscale(bool), subscribe and getSnapshot.

- [x] Write behavior tests for queued to processing to done, scaling, pause, retry, filtering, size validation, and text extraction. Run red.
- [x] Implement scheduler-driven store and delayed API facade. Run npm test green.

## Task 2: Interface

Files: src/main.jsx, src/App.jsx, src/styles.css, src/components/*, src/pages/*.

- [x] Build shared shell and reusable table, status, skeleton, and chart primitives.
- [x] Implement Upload, Results, Dashboard, Terms, Privacy with live shared state.
- [x] Verify upload, burst, combined filters, details, retries, pause, route history, mobile and keyboard in browser.

## Task 3: Delivery

- [x] Run full tests and production build; inspect browser console and rendered screens.
- [x] Document startup and API migration. Copy source to Desktop/Rootbox without overwriting original brief; package source in outputs.
- [x] Verify Desktop files and open local preview.

## Verification record

12 tests passed. Production build passed. Browser verified upload view, initial skeleton, 300-file burst, 8-worker scaling, pause, combined filters, file details, successful retry, Terms and Privacy. File-picker automation and viewport override were unavailable; documented in FRONTEND.md. Review findings for immutable snapshots, paused elapsed time, and full text search were reproduced with failing tests and fixed; a completion/failure event regression was also fixed.
