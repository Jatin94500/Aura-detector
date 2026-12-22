import type {
  ChainBlock,
  ChainVerificationReport,
  FusionMode,
  FusionModelMetrics,
  PqcStatus,
  RuntimeState,
  SealResult,
  SerialPortInfo,
  SessionMeta,
  SingleVerifyResult,
  TelemetryFrame,
} from './types';

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getState: () => jsonReq<RuntimeState>('/api/state'),
  getPorts: () => jsonReq<{ ports: SerialPortInfo[] }>('/api/ports'),
  getRaw: () => jsonReq<{ lines: string[] }>('/api/raw'),
  connectSerial: (port: string, baud = 115200, device_label?: string) =>
    jsonReq<RuntimeState>('/api/source/serial/connect', {
      method: 'POST',
      body: JSON.stringify({ port, baud, device_label }),
    }),
  disconnectSerial: () =>
    jsonReq<RuntimeState>('/api/source/serial/disconnect', { method: 'POST' }),
  sendSerialCommand: (command: string) =>
    jsonReq<{ sent: boolean; command: string }>('/api/source/serial/command', {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  startSimulator: (
    scenario: 'mixed_forensic' | 'idle_baseline' | 'burst_stress' = 'mixed_forensic',
    interval_ms = 250,
    device_label?: string,
  ) =>
    jsonReq<RuntimeState>('/api/source/simulator/start', {
      method: 'POST',
      body: JSON.stringify({ scenario, interval_ms, device_label }),
    }),
  stopAll: () => jsonReq<RuntimeState>('/api/source/stop', { method: 'POST' }),
  startCalibration: () => jsonReq<{ calibrating: boolean }>('/api/calibrate/start', { method: 'POST' }),
  finishCalibration: () =>
    jsonReq<{ calibrating: boolean; result: RuntimeState['calibration_result'] }>(
      '/api/calibrate/finish',
      { method: 'POST' },
    ),
  updateThresholds: (thresholds: Record<string, number>, fusion_mode?: FusionMode) =>
    jsonReq<{
      thresholds: Record<string, number>;
      fusion_mode: FusionMode;
      onnx_model_available?: boolean;
      rf_model_available: boolean;
    }>(
      '/api/settings/thresholds',
      {
        method: 'POST',
        body: JSON.stringify({ thresholds, fusion_mode }),
      },
    ),
  getModelMetrics: () =>
    jsonReq<{ available: boolean; active_mode: FusionMode; metrics: FusionModelMetrics | null }>(
      '/api/model/metrics',
    ),
  reloadModels: () =>
    jsonReq<{ reloaded: Record<string, boolean>; active_mode: FusionMode; metrics: FusionModelMetrics | null }>(
      '/api/model/reload',
      { method: 'POST' },
    ),
  startRecord: (device_name: string, label_idx: number) =>
    jsonReq<RuntimeState>('/api/dataset/record/start', {
      method: 'POST',
      body: JSON.stringify({ device_name, label_idx }),
    }),
  stopRecord: () => jsonReq<RuntimeState>('/api/dataset/record/stop', { method: 'POST' }),
  datasetExportUrl: () => '/api/dataset/export',
  injectSimulatorEvent: (label: string, duration_s = 4.0) =>
    jsonReq<{ ok: boolean; label: string }>('/api/source/simulator/inject', {
      method: 'POST',
      body: JSON.stringify({ label, duration_s }),
    }),
  addBookmark: (sessionId: string, note: string) =>
    jsonReq<{ block: ChainBlock }>(`/api/sessions/${encodeURIComponent(sessionId)}/bookmark`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  verifySingleBlock: (block: ChainBlock, expected_prev_hash: string) =>
    jsonReq<SingleVerifyResult>('/api/pqc/verify-single', {
      method: 'POST',
      body: JSON.stringify({ block, expected_prev_hash }),
    }),
  sealReport: (
    sessionId: string,
    case_details: Record<string, string>,
    pinned_seqs: number[],
    included_sections: string[],
    seal_algorithm = 'ML-DSA-65',
  ) =>
    jsonReq<SealResult>(`/api/sessions/${encodeURIComponent(sessionId)}/seal`, {
      method: 'POST',
      body: JSON.stringify({ case_details, pinned_seqs, included_sections, seal_algorithm }),
    }),
  uploadOnnxModel: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/model/upload', { method: 'POST', body: fd });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        detail = (await res.json()).detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return res.json() as Promise<{ ok: boolean; active_mode: FusionMode; metrics: FusionModelMetrics | null }>;
  },
  clearSimulatorSessions: () =>
    jsonReq<{ deleted_count: number }>('/api/sessions/simulator', { method: 'DELETE' }),
  exportJsonlUrl: (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/export/jsonl`,
  exportZipUrl: (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/export/zip`,
  publicKeyUrl: () => '/api/pqc/public-key',
  getSessions: () => jsonReq<{ sessions: SessionMeta[] }>('/api/sessions'),
  newSession: (device_label: string, notes = '') =>
    jsonReq<{ session: SessionMeta }>('/api/sessions/new', {
      method: 'POST',
      body: JSON.stringify({ device_label, notes }),
    }),
  getSessionFrames: (sessionId: string, limit = 600) =>
    jsonReq<{ session_id: string; frames: TelemetryFrame[] }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/frames?limit=${limit}`,
    ),
  getSessionEvents: (sessionId: string) =>
    jsonReq<{ session_id: string; blocks: ChainBlock[] }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/events`,
    ),
  verifySession: (sessionId: string) =>
    jsonReq<ChainVerificationReport>(`/api/sessions/${encodeURIComponent(sessionId)}/verify`),
  verifyBundle: (blocks: ChainBlock[], public_key_b64?: string) =>
    jsonReq<ChainVerificationReport>('/api/pqc/verify-bundle', {
      method: 'POST',
      body: JSON.stringify({ blocks, public_key_b64 }),
    }),
  rotateKeys: () => jsonReq<PqcStatus>('/api/pqc/rotate', { method: 'POST' }),
  exportJsonUrl: (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/export/json`,
  exportCsvUrl: (sessionId: string, kind: 'frames' | 'events') =>
    `/api/sessions/${encodeURIComponent(sessionId)}/export/csv?kind=${kind}`,
  firmwareUrl: (target: 'main' | 'test' | 'wiring') => `/api/firmware/${target}`,
};
