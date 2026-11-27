import { useEffect, useState } from 'react';
import { api } from '../api/index.js';
import Chart from '../components/Chart.jsx';
import { Skeleton } from '../components/ui.jsx';

export default function CloudDashboard() {
  const [samples, setSamples] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let timer;
    async function poll() {
      try {
        const result = await api.getMetrics();
        if (!active) return;
        const time = Date.parse(result.observedAt);
        setSamples(previous => [...previous.filter(sample => sample.time >= time - 300000), { ...result, time }]);
        setError('');
      } catch (failure) {
        if (active) setError(failure.message);
      } finally {
        if (active) timer = setTimeout(poll, 5000);
      }
    }
    poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const current = samples.at(-1);
  const metrics = current ? [
    ['Queue depth', current.queueDepth, 'files'],
    ['Reporting workers', current.reportingWorkers, 'workers'],
    ['Throughput', current.throughput, 'files/min'],
    ['Average wait', current.averageWait === null ? 'Unavailable' : Number(current.averageWait).toFixed(1), 's'],
  ] : [];
  return <>
    <div className="page-heading"><div><h1>Pipeline dashboard</h1><p>Queue and processing activity for your account.</p></div></div>
    {error && <p role="alert" className="error-message">{error} {current && 'Showing the last available sample.'}</p>}
    {!current && !error && <Skeleton rows={3} />}
    {current && <>
      <div className="metrics-strip">
        {metrics.map(([label, value, unit]) => <section key={label} className="metric">
          <h2>{label}</h2><strong className="mono">{value}</strong>
          {value !== 'Unavailable' && <span className="metric-unit">{unit}</span>}
        </section>)}
      </div>
      <section className="dashboard-chart-section">
        <h2>Queue depth over time</h2>
        <Chart data={samples} field="queueDepth" label="Queue depth" windowMinutes={5} />
        <p className="caption">Samples collected since opening this page. Last observed {new Date(current.time).toLocaleTimeString()}.</p>
        <p className="caption">{current.processing} of your files processing. Reporting workers include all workers with a heartbeat in the last three minutes.</p>
      </section>
    </>}
  </>;
}
