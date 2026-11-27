import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type IngestStatus = 'queued' | 'processing' | 'done' | 'failed';

export type IngestFile = {
  id: string;
  name: string;
  extension: string;
  type: string;
  size: number;
  tags: string[];
  uploadedAt: string;
  status: IngestStatus;
  progress: number;
  waitTime: number;
};

export type PipelineMetrics = {
  queueDepth: number;
  activeWorkers: number;
  throughput: number;
  averageWaitTime: number;
  queueHistory: number[];
};

type RootboxContextValue = {
  files: IngestFile[];
  metrics: PipelineMetrics;
  isReady: boolean;
  addFiles: (files: File[]) => void;
  retryFile: (id: string) => void;
  removeFile: (id: string) => void;
  clearCompleted: () => void;
};

const STORAGE_KEY = 'rootbox-ingest-files';
const HISTORY_KEY = 'rootbox-queue-history';
const seededFiles: IngestFile[] = [
  { id: 'seed-1', name: 'northstar_contract_2024.pdf', extension: 'PDF', type: 'application/pdf', size: 2481930, tags: ['contract', 'northstar'], uploadedAt: '2024-06-18T09:42:00Z', status: 'done', progress: 100, waitTime: 8 },
  { id: 'seed-2', name: 'warehouse-intake-june.csv', extension: 'CSV', type: 'text/csv', size: 834120, tags: ['warehouse', 'intake'], uploadedAt: '2024-06-18T09:38:00Z', status: 'done', progress: 100, waitTime: 13 },
  { id: 'seed-3', name: 'brand-assets-v3.zip', extension: 'ZIP', type: 'application/zip', size: 18420231, tags: ['assets', 'brand'], uploadedAt: '2024-06-18T09:31:00Z', status: 'done', progress: 100, waitTime: 21 },
  { id: 'seed-4', name: 'q2-site-photography_01.jpg', extension: 'JPG', type: 'image/jpeg', size: 4278901, tags: ['photography', 'q2'], uploadedAt: '2024-06-18T09:26:00Z', status: 'done', progress: 100, waitTime: 17 },
  { id: 'seed-5', name: 'vendor-onboarding.docx', extension: 'DOCX', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 388210, tags: ['vendor', 'onboarding'], uploadedAt: '2024-06-18T09:14:00Z', status: 'done', progress: 100, waitTime: 11 },
  { id: 'seed-6', name: 'inbound-manifest-0618.json', extension: 'JSON', type: 'application/json', size: 12940, tags: ['manifest', 'inbound'], uploadedAt: '2024-06-18T09:05:00Z', status: 'done', progress: 100, waitTime: 6 },
];

const readFiles = (): IngestFile[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return Array.isArray(parsed) && parsed.length ? parsed : seededFiles;
  } catch {
    return seededFiles;
  }
};

const readHistory = (): number[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null');
    return Array.isArray(parsed) ? parsed.slice(-24) : [2, 2, 1, 3, 2, 1, 1, 0, 2, 1, 0, 1];
  } catch {
    return [2, 2, 1, 3, 2, 1, 1, 0, 2, 1, 0, 1];
  }
};

const extensionFor = (file: File) => {
  const raw = file.name.split('.').pop()?.toUpperCase() || 'FILE';
  return raw.slice(0, 6);
};

const tagsFor = (name: string) => {
  const base = name.replace(/\.[^/.]+$/, '').split(/[-_ ]+/).filter(Boolean);
  return base.slice(0, 2).map((part) => part.toLowerCase().slice(0, 16));
};

const RootboxContext = createContext<RootboxContextValue | null>(null);

export function RootboxProvider({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<IngestFile[]>(readFiles);
  const [queueHistory, setQueueHistory] = useState<number[]>(readHistory);
  const [isReady, setIsReady] = useState(false);
  const lastTick = useRef(Date.now());

  useEffect(() => {
    const timer = window.setTimeout(() => setIsReady(true), 260);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
  }, [files]);

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(queueHistory));
  }, [queueHistory]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsed = Math.max(1, Math.round((now - lastTick.current) / 1000));
      lastTick.current = now;
      setFiles((current) => {
        const next = current.map((file) => file.status === 'queued' ? { ...file, waitTime: file.waitTime + elapsed } : file);
        const active = next.filter((file) => file.status === 'processing').length;
        let workers = active;
        const started = next.map((file) => {
          if (file.status === 'queued' && workers < 3) {
            workers += 1;
            return { ...file, status: 'processing' as const, progress: Math.max(3, file.progress) };
          }
          return file;
        });
        const updated: IngestFile[] = started.map((file): IngestFile => {
          if (file.status !== 'processing') return file;
          const progress = Math.min(100, file.progress + 9 + (file.id.charCodeAt(0) % 7));
          if (progress < 100) return { ...file, progress };
          const shouldFail = file.name.toLowerCase().includes('fail') || file.extension === 'EXE';
          return { ...file, progress: 100, status: shouldFail ? 'failed' as const : 'done' as const, tags: shouldFail ? ['needs-review'] : (file.tags.length ? file.tags : tagsFor(file.name)) };
        });
        setQueueHistory((history) => [...history, updated.filter((file) => file.status === 'queued' || file.status === 'processing').length].slice(-24));
        return updated;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const addFiles = (incoming: File[]) => {
    const now = new Date().toISOString();
    const additions = incoming.map((file, index): IngestFile => ({
      id: `${Date.now()}-${index}-${file.name}`,
      name: file.name,
      extension: extensionFor(file),
      type: file.type || 'application/octet-stream',
      size: file.size,
      tags: tagsFor(file.name),
      uploadedAt: now,
      status: 'queued',
      progress: 0,
      waitTime: 0,
    }));
    setFiles((current) => [...additions, ...current]);
  };

  const retryFile = (id: string) => {
    setFiles((current) => current.map((file) => file.id === id ? { ...file, status: 'queued', progress: 0, waitTime: 0 } : file));
  };

  const removeFile = (id: string) => setFiles((current) => current.filter((file) => file.id !== id));
  const clearCompleted = () => setFiles((current) => current.filter((file) => file.status !== 'done'));

  const metrics = useMemo<PipelineMetrics>(() => {
    const queueDepth = files.filter((file) => file.status === 'queued').length;
    const activeWorkers = files.filter((file) => file.status === 'processing').length;
    const done = files.filter((file) => file.status === 'done');
    return {
      queueDepth,
      activeWorkers,
      throughput: Math.round((done.length / 3.6) * 10) / 10,
      averageWaitTime: done.length ? Math.round(done.reduce((sum, file) => sum + file.waitTime, 0) / done.length) : 0,
      queueHistory: queueHistory.length ? queueHistory : [queueDepth],
    };
  }, [files, queueHistory]);

  return <RootboxContext.Provider value={{ files, metrics, isReady, addFiles, retryFile, removeFile, clearCompleted }}>{children}</RootboxContext.Provider>;
}

export function useRootbox() {
  const value = useContext(RootboxContext);
  if (!value) throw new Error('useRootbox must be used inside RootboxProvider');
  return value;
}