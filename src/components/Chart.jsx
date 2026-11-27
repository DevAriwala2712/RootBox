import { formatTime } from '../api/model.js';

/** Native SVG, unfilled thin lines and a real timestamp x-axis. */
export default function Chart({ data, field = 'queueDepth', label = 'Queue depth', compact = false, windowMinutes = 5 }) {
  const end = data.at(-1)?.time || Date.now();
  const start = end - windowMinutes * 60000;
  const values = data.filter(point => point.time >= start);
  const max = Math.max(field === 'workerCount' ? 8 : 10, ...values.map(point => point[field]));
  const width = 680; const height = compact ? 125 : 220;
  const pad = { left: compact ? 8 : 38, right: 10, top: 12, bottom: compact ? 12 : 30 };
  const w = width - pad.left - pad.right; const h = height - pad.top - pad.bottom;
  const points = values.map(point => `${pad.left + ((point.time - start) / (end - start)) * w},${pad.top + h - point[field] / max * h}`).join(' ');
  return <div className={`chart ${compact ? 'chart-compact' : ''}`}><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${values.at(-1)?.[field]?.toFixed(0) || 0} currently, last ${windowMinutes} minutes`} preserveAspectRatio="none"><title>{label} over the last {windowMinutes} minutes</title>{[0, 0.25, 0.5, 0.75, 1].map(fraction => <g key={fraction}><line x1={pad.left} y1={pad.top + h * fraction} x2={width - pad.right} y2={pad.top + h * fraction} className="chart-grid" vectorEffect="non-scaling-stroke" />{!compact && <text x={pad.left - 10} y={pad.top + h * fraction + 4} textAnchor="end">{Math.round(max * (1 - fraction))}</text>}</g>)}{!compact && [0, 0.25, 0.5, 0.75, 1].map(fraction => <text key={fraction} x={pad.left + w * fraction} y={height - 4} textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'}>{formatTime(start + (end - start) * fraction).slice(0, 5)}</text>)}{values.length > 1 && <polyline points={points} className="chart-line" vectorEffect="non-scaling-stroke" />}{values.length === 1 && <path d={`M${pad.left},${pad.top+h} H${width-pad.right}`} className="chart-line" vectorEffect="non-scaling-stroke" />}</svg></div>;
}
