import { createCloudApi } from './cloud.js';
import { createPipeline } from './mockPipeline.js';
import { demoFiles, prepareUpload } from './model.js';

const pipeline = createPipeline();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Standalone demo used only when explicitly enabled. */
const mockApi = {
  getSnapshot: pipeline.getSnapshot,
  subscribe: pipeline.subscribe,
  async load() { pipeline.start(); await delay(650); return pipeline.getSnapshot(); },
  async upload(files) { const { accepted, rejected } = await prepareUpload(files); await delay(400); const added = pipeline.enqueue(accepted); return { added, rejected }; },
  async burst(count = 300) { await delay(350); return pipeline.enqueue(demoFiles(count)); },
  async retry(id) { await delay(150); pipeline.retry(id); },
  pause: pipeline.setPaused,
  autoscale: pipeline.setAutoscale,
  stop: pipeline.stop,
};

const apiUrl = (import.meta.env.VITE_ROOTBOX_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const domain = import.meta.env.VITE_ROOTBOX_COGNITO_DOMAIN;
const clientId = import.meta.env.VITE_ROOTBOX_COGNITO_CLIENT_ID;
const cognito = domain || clientId ? { domain, clientId } : undefined;
export const api = import.meta.env.VITE_ROOTBOX_DEMO === '1' ? mockApi : createCloudApi(apiUrl, { cognito });
