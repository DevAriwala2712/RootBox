const terms = [
  ['About this demo', 'Rootbox is a demonstration frontend for a file ingestion and classification pipeline. Processing, storage, worker allocation, and metrics are simulated in your browser. This demo does not provide production cloud storage or guarantee file availability.'],
  ['Using the workspace', 'Use files you own or have permission to process. Do not rely on the demo as your only copy of a file. Keep original files in a separate location. Files larger than 100 MB are rejected. Classification and sample text may be incomplete or inaccurate.'],
  ['Session and availability', 'Session records are held in browser memory and reset when the page is refreshed or closed. The interface may include sample records. The demo is provided as available, without a service availability commitment.'],
  ['Limits of this version', 'There are no user accounts, cloud retention services, payment features, or sharing permissions in this version. No purchase or subscription is created through the demo. A production deployment will require its own service terms.'],
];
const privacy = [
  ['What the demo reads', 'When you choose or drop files, Rootbox reads the file name and size. For TXT, MD, CSV, and JSON files up to 1 MB, it also reads their text content to support local text search. Other formats use file-name metadata for simulated classification.'],
  ['Where your data stays', 'File metadata, extracted text, and processing events stay in the memory of the current browser tab. This frontend does not upload your selected files to AWS or another application server. Refreshing or closing the tab clears the session.'],
  ['Cookies, fonts, and analytics', 'This demo does not set application cookies, use analytics, or store file records in local storage. IBM Plex font files are bundled with the application rather than requested from a third-party font service. Your web host may handle ordinary request logs under its own policy.'],
  ['Your choices', 'You can inspect file details in the workspace. To remove all session data, refresh or close this tab. Avoid selecting sensitive documents in any demonstration environment. If a real backend is connected later, its data handling and retention must be documented before use.'],
];
export default function Legal({ kind, cloud = false }) {
  const isPrivacy = kind === 'privacy';
  if (cloud) return <article className="legal-page">
    <a href="#/upload">Back to workspace</a>
    <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Service'}</h1>
    <p className="legal-intro">{isPrivacy
      ? 'In connected mode, selected files are sent to the configured object store. The backend keeps file names, sizes, status, and the owner identifier in PostgreSQL. The browser keeps your access token for the current tab. Contact the workspace operator for retention and deletion details.'
      : 'This development workspace accepts files you have permission to store. Keep a separate copy of your files and use sample data for testing.'}</p>
  </article>;

  return <article className="legal-page"><a className="text-link" href="#/upload">Back to workspace</a><div className="eyebrow">WORKSPACE POLICIES</div><h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Service'}</h1><p className="legal-date mono">Effective 26 November 2026</p><p className="legal-intro">These policies describe the Rootbox local demonstration.</p>{(isPrivacy ? privacy : terms).map(([title, content], i) => <section key={title}><h2><span className="mono muted">{String(i + 1).padStart(2,'0')}</span>{title}</h2><p>{content}</p></section>)}<div className="legal-footer"><a href={isPrivacy ? '#/terms' : '#/privacy'}>{isPrivacy ? 'Read the Terms of Service' : 'Read the Privacy Policy'}</a></div></article>;
}
