# Rootbox product roadmap

[Repository overview](../README.md) · [Hosted workspace](https://main.d2itl3lzg3o04b.amplifyapp.com/) · [Current architecture](ARCHITECTURE.md)

The organizer helps a batch owner turn a mixed upload into a reviewed folder structure and a downloadable ZIP. For group submissions, teammates can contribute through an upload-only link and the owner can see which deliverables are missing.

## Available now

The hosted workspace supports authenticated bulk upload, processing status, search across filenames and extracted text, original files, and pipeline metrics. See the [recorded demonstration](submission/03-Hosted-demo.mp4?raw=true) for that workflow.

The repository includes a rules-based **Organize batch** preview. It suggests one folder per processed file, shows the matched keyword, and sends missing or conflicting matches to **Needs review**. The preview displays suggestions only. It can be enabled [locally for trusted files](LIVE_SETUP.md#try-the-batch-organizer-with-trusted-files) or [for one designated hosted account](HOSTED_DEPLOYMENT.md#publish-the-frontend-and-test).

## Implementation order

| Milestone | Scope | Acceptance check |
| --- | --- | --- |
| 1. Review and cleanup | Persist folder moves and exclusions. Group exact duplicates with the existing owner-scoped SHA-256 hashes. Add literal custom keyword rules with whole-word and `Contains` matching. | Keep one entry from an identical pair, retain both entries for different revisions, and preserve manual moves when suggestions are refreshed. |
| 2. Missing-file checklist | Store required and optional items per batch. Start with a semester-submission preset. Suggest files by name or extracted text and let the owner confirm a match or attach a file manually. | A proposal, architecture diagram, demo, source package, and report can each be tracked. Excluding an approved file makes its item incomplete again. |
| 3. ZIP export | Queue an export from a snapshot of the approved file list and folder paths. Build it from the private S3 originals and give the owner an expiring download link. Show which required items are missing before the owner confirms export. | The ZIP matches its reviewed snapshot after later edits. Same-name files both survive, excluded files stay out, and other accounts cannot download it. |
| 4. Malware screening | Gate extraction, previews, downloads, ZIP export, and Gemini on a passing scan for the exact source object. Show pending, threat detected, and couldn’t scan states. | Pending, skipped, failed, and threat-positive scans block the protected actions. A passing result releases processing for the scanned object. |
| 5. Signed-in collection links | Give the owner one expiring, revocable link per batch. Sign contributors in with Cognito and let them upload into that batch without seeing its files or checklist. | A second account can submit a missing file but cannot read the batch. Closing the link stops new uploads from being authorized. |
| 6. Optional Gemini sorting | Keep rules as the default. With explicit consent, send bounded text excerpts from unresolved, scanned files to Gemini. Validate the response against allowable folders and keep failures in **Needs review**. | Rule-only batches make no provider calls. Provider errors preserve manual decisions. Compare manual moves, time to approved ZIP, and API cost on the same labeled batch. |

Use trusted fixtures for early organizer work. Put malware screening in place before opening the workflow to general uploads or enabling Gemini for uploaded content.

## Checklist behavior

Use **Missing**, **Needs review**, and **Complete**. A required item is complete when the batch owner approves a matching file and includes it in the planned export. Keyword matches are suggestions. If the owner excludes the file, the item requires a replacement or an explicit decision to export without it.

## Collection permissions

The batch and submitted files remain owned by the account that created the batch. Record the contributor separately. Require an active invite and authenticated identity before issuing an upload URL. Enforce a batch-wide quota and restrict upload completion to the contributor’s own authorized files. Keep the owner’s file listing, search, downloads, and exports under the existing owner authorization.

The initial link is valid for seven days unless the owner closes it sooner. Anyone with the active link and a Rootbox account can submit. Closing the link blocks new upload authorizations. A URL already issued to S3 remains usable until it expires.

## End-to-end release check

In a staging workspace, the owner creates the semester checklist and shares a collection link. A second account uploads the missing architecture diagram. The owner approves the match, excludes a duplicate, and downloads the reviewed ZIP. Verify through both the UI and API that the contributor cannot read the batch or fetch its ZIP, and that a closed link cannot authorize another upload.

After that workflow is in use, evaluate reusable presets, OCR for scanned PDFs, and near-duplicate review based on where owners spend the most time making corrections.
