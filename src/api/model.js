export const MAX_FILE_SIZE = 100 * 1024 * 1024;

export function describeFile(name) {
  const ext = name.split('.').pop().toLowerCase();
  const types = { pdf: 'PDF', csv: 'CSV', xlsx: 'Spreadsheet', xls: 'Spreadsheet', doc: 'Document', docx: 'Document', txt: 'Text', md: 'Text', json: 'JSON', png: 'Image', jpg: 'Image', jpeg: 'Image', webp: 'Image', svg: 'Image', zip: 'Archive', gz: 'Archive', tar: 'Archive', pptx: 'Presentation' };
  const type = types[ext] || 'Other';
  const lower = name.toLowerCase();
  const tag = /invoice|receipt|budget|expense|finance|payroll/.test(lower) ? 'finance'
    : /contract|agreement|legal/.test(lower) ? 'legal'
    : /research|study|analysis/.test(lower) ? 'research'
    : /design|brand|logo|wireframe/.test(lower) ? 'design'
    : /meeting|notes|minutes/.test(lower) ? 'operations' : 'general';
  return { type, tags: [tag, type === 'Image' ? 'image' : type === 'CSV' || type === 'Spreadsheet' ? 'data' : 'document'] };
}

export function filterFiles(files, { query = '', type = 'all', tag = 'all', status = 'all' } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter(file => (type === 'all' || file.type === type)
    && (tag === 'all' || file.tags.includes(tag)) && (status === 'all' || file.status === status)
    && terms.every(term => `${file.name} ${file.type} ${file.tags.join(' ')} ${file.text || ''}`.toLowerCase().includes(term)));
}

export async function prepareUpload(files) {
  const accepted = []; const rejected = [];
  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) { rejected.push(`${file.name} exceeds the 100 MB file limit.`); continue; }
    let text = '';
    if (file.size <= 1024 * 1024 && (/^(text\/|application\/json)/.test(file.type) || /\.(txt|md|csv|json)$/i.test(file.name))) {
      try { text = await file.text(); } catch { /* Metadata remains searchable if text is unreadable. */ }
    }
    accepted.push({ name: file.name, size: file.size, text });
  }
  return { accepted, rejected };
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
export const formatTime = stamp => new Date(stamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function demoFiles(count = 24) {
  const names = ['invoice_november.pdf', 'brand_guidelines.pdf', 'research_notes.txt', 'expenses_q4.csv', 'contract_vendor.docx', 'site_plan.png', 'meeting_minutes.txt', 'budget_2026.xlsx', 'product_photograph.jpg', 'analysis_report.pdf', 'customer_export.csv', 'project_brief.pdf'];
  return Array.from({ length: count }, (_, index) => ({
    name: count > 24 ? `${names[index % names.length].replace(/\.[^.]+$/, '')}_${String(index + 1).padStart(3, '0')}.${names[index % names.length].split('.').pop()}` : names[index % names.length],
    size: 12500 + ((index * 837131) % 5400000),
    text: 'Sample workspace file. Quarterly procurement forecast, project review, documentation and planning.',
    failOnce: index > 0 && index % 37 === 0,
    demo: true,
  }));
}
