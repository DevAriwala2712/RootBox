export function filterReviewFiles(files, decisions, query, view) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter(file => {
    const name = file.name.toLowerCase();
    if (!terms.every(term => name.includes(term))) return false;
    const decision = decisions[file.id];
    if (view === 'all') return true;
    if (view === 'pending') return file.status !== 'done';
    if (file.status !== 'done') return false;
    if (view === 'needs-folder') return (decision?.folder || file.folder) === 'Needs review';
    if (view === 'included') return Boolean(decision?.included);
    return view === 'excluded' && !decision?.included;
  });
}

export function visibleReadySelection(files, selection) {
  const available = files.filter(file => file.status === 'done').map(file => file.id);
  const selected = available.filter(id => selection.has(id));
  const all = available.length > 0 && available.length === selected.length;
  return { available, selected, all, some: selected.length > 0 && !all };
}

export function applyReviewDecision(review, ids, patch) {
  let files;
  for (const id of ids) {
    const previous = review.files[id];
    if (previous && Object.entries(patch).every(([key, value]) => previous[key] === value)) continue;
    files ??= { ...review.files };
    files[id] = { folder: null, included: false, ...previous, ...patch };
  }
  return files ? { ...review, files } : review;
}
