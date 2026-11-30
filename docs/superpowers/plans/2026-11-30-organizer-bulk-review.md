# Organizer bulk review implementation plan

## Goal

Make it easy to find and review files, update many rows in one action, and move from the saved checklist to ZIP export.

## Approach

Add three tabs to the existing Organizer route. Keep one draft review across all tabs and use the existing review API to save it. Scope selection to visible, successfully processed rows inside the current batch.

- [x] Test review filters, partial and full selection, and bulk edits. Keep unrelated file choices and manual exclusions intact.
- [x] Add filename search, review filters, a select-all checkbox, and bulk controls to Files. Keep the existing per-file folder and ZIP controls.
- [x] Separate Checklist and ZIP export from the file viewer. Verify keyboard tab navigation, narrow layouts, and draft persistence across tabs.
- [x] Run the frontend tests, verify a browser workflow on disposable files, publish the Amplify build, and confirm the update on the hosted preview.
