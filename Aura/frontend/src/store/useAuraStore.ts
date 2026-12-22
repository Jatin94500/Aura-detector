import { create } from 'zustand';
import { toast } from 'sonner';
import { api } from '../lib/api';
import type {
  ChainBlock,
  ChainVerificationReport,
  FusionMode,
  FusionModelMetrics,
  NavRoute,
  RuntimeState,
  SerialPortInfo,
  SessionMeta,
  TelemetryFrame,
} from '../lib/types';

interface AuraStore {
  route: NavRoute;
  setRoute: (route: NavRoute) => void;

  wsConnected: boolean;
  runtime: RuntimeState | null;
  frames: TelemetryFrame[];
  blocks: ChainBlock[];
  rawLines: string[];
  ports: SerialPortInfo[];
  sessions: SessionMeta[];
  modelMetrics: FusionModelMetrics | null;
  lastVerify: ChainVerificationReport | null;
  selectedBlock: ChainBlock | null;
  pinnedSeqs: number[];
  commandOpen: boolean;
  timelinePaused: boolean;
  bootstrapped: boolean;
  error: string | null;

  setSelectedBlock: (block: ChainBlock | null) => void;
  togglePinnedSeq: (seq: number) => void;
  clearPinnedSeqs: () => void;
  clearRawLines: () => void;
  setCommandOpen: (open: boolean) => void;
  setTimelinePaused: (paused: boolean) => void;

  connectWs: () => () => void;
  refreshPorts: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshRaw: () => Promise<void>;
  refreshModelMetrics: () => Promise<void>;
  startSimulator: (scenario?: 'mixed_forensic' | 'idle_baseline' | 'burst_stress') => Promise<void>;
  stopAll: () => Promise<void>;
  connectSerial: (port: string, baud?: number, deviceLabel?: string) => Promise<void>;
  disconnectSerial: () => Promise<void>;
  sendSerialCommand: (command: string) => Promise<void>;
  startCalibration: () => Promise<void>;
  finishCalibration: () => Promise<void>;
  startRecording: (deviceName: string, labelIdx: number) => Promise<void>;
  stopRecording: () => Promise<void>;
  injectEvent: (label: string, durationS?: number) => Promise<void>;
  addBookmark: (note: string) => Promise<void>;
  clearSimSessions: () => Promise<void>;
  verifyActiveChain: () => Promise<ChainVerificationReport | null>;
  saveThresholds: (thresholds: Record<string, number>, fusionMode?: FusionMode) => Promise<void>;
  createNewSession: (deviceLabel: string, notes?: string) => Promise<void>;
  rotatePqcKeys: () => Promise<void>;
  loadSession: (sessionId: string) => Promise<void>;
}

const MAX_FRAMES = 400;
const MAX_RAW = 140;

export const useAuraStore = create<AuraStore>((set, get) => ({
  route: 'home',
  setRoute: (route) => set({ route }),

  wsConnected: false,
  runtime: null,
  frames: [],
  blocks: [],
  rawLines: [],
  ports: [],
  sessions: [],
  modelMetrics: null,
  lastVerify: null,
  selectedBlock: null,
  pinnedSeqs: [],
  commandOpen: false,
  timelinePaused: false,
  bootstrapped: false,
  error: null,

  setSelectedBlock: (selectedBlock) => set({ selectedBlock }),
  togglePinnedSeq: (seq) =>
    set((s) => ({
      pinnedSeqs: s.pinnedSeqs.includes(seq)
        ? s.pinnedSeqs.filter((x) => x !== seq)
        : [...s.pinnedSeqs, seq],
    })),
  clearPinnedSeqs: () => set({ pinnedSeqs: [] }),
  clearRawLines: () => set({ rawLines: [] }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setTimelinePaused: (timelinePaused) => set({ timelinePaused }),

  connectWs: () => {
    let closed = false;
    let ws: WebSocket | null = null;
    let timer: number | null = null;

    const open = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/live`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        set({ wsConnected: true, error: null });
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'bootstrap') {
            set({
              runtime: msg.state,
              frames: Array.isArray(msg.frames) ? msg.frames.slice(-MAX_FRAMES) : [],
              blocks: Array.isArray(msg.blocks) ? msg.blocks : [],
              bootstrapped: true,
              error: null,
            });
          } else if (msg.type === 'state') {
            set((s) => {
              const prevId = s.runtime?.active_session?.session_id;
              const nextId = msg.state?.active_session?.session_id;
              const changed = prevId && nextId && prevId !== nextId;
              return {
                runtime: msg.state,
                frames: changed ? [] : s.frames,
                blocks: changed ? [] : s.blocks,
                lastVerify: changed ? null : s.lastVerify,
              };
            });
          } else if (msg.type === 'frame') {
            const frame = msg.frame as TelemetryFrame;
            set((s) => {
              const nextFrames = [...s.frames, frame];
              if (nextFrames.length > MAX_FRAMES) nextFrames.splice(0, nextFrames.length - MAX_FRAMES);
              const nextRaw = frame.raw_line ? [...s.rawLines, frame.raw_line] : s.rawLines;
              if (nextRaw.length > MAX_RAW) nextRaw.splice(0, nextRaw.length - MAX_RAW);
              return {
                frames: nextFrames,
                rawLines: nextRaw,
                runtime: s.runtime ? { ...s.runtime, last_frame: frame } : s.runtime,
              };
            });
          } else if (msg.type === 'event') {
            const block = msg.block as ChainBlock;
            set((s) => ({
              blocks: [...s.blocks, block],
              lastVerify: null,
            }));
          } else if (msg.type === 'raw') {
            set((s) => {
              const nextRaw = [...s.rawLines, String(msg.line)];
              if (nextRaw.length > MAX_RAW) nextRaw.splice(0, nextRaw.length - MAX_RAW);
              return { rawLines: nextRaw };
            });
          } else if (msg.type === 'error') {
            toast.error(String(msg.message));
            set({ error: String(msg.message) });
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        set({ wsConnected: false });
        if (!closed) {
          timer = window.setTimeout(open, 2000);
        }
      };

      ws.onerror = () => {
        set({ wsConnected: false });
      };
    };

    open();

    // Prime auxiliary data
    get().refreshPorts();
    get().refreshSessions();
    get().refreshRaw();
    get().refreshModelMetrics();

    return () => {
      closed = true;
      if (timer !== null) window.clearTimeout(timer);
      ws?.close();
    };
  },

  refreshPorts: async () => {
    try {
      const res = await api.getPorts();
      set({ ports: res.ports });
    } catch {
      // backend may still be starting
    }
  },

  refreshSessions: async () => {
    try {
      const res = await api.getSessions();
      set({ sessions: res.sessions });
    } catch {
      // ignore
    }
  },

  refreshRaw: async () => {
    try {
      const res = await api.getRaw();
      set({ rawLines: res.lines });
    } catch {
      // ignore
    }
  },

  refreshModelMetrics: async () => {
    try {
      const res = await api.getModelMetrics();
      set({ modelMetrics: res.metrics });
    } catch {
      // ignore
    }
  },

  startRecording: async (deviceName, labelIdx) => {
    try {
      const state = await api.startRecord(deviceName, labelIdx);
      set({ runtime: state });
      toast.info(`Recording 3 s overlapping windows for ${deviceName}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to start recording');
    }
  },

  stopRecording: async () => {
    try {
      const state = await api.stopRecord();
      set({ runtime: state });
      toast.success(`Stopped recording (${state.record_windows_saved ?? 0} windows saved)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to stop recording');
    }
  },

  injectEvent: async (label, durationS = 4.0) => {
    try {
      await api.injectSimulatorEvent(label, durationS);
      toast.info(`Injected ${label} (${durationS}s)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Injection failed');
    }
  },

  addBookmark: async (note) => {
    const sid = get().runtime?.active_session?.session_id;
    if (!sid || !note.trim()) return;
    try {
      const res = await api.addBookmark(sid, note.trim());
      const block = res.block;
      set((s) => ({
        blocks: s.blocks.some((b) => b.seq === block.seq) ? s.blocks : [...s.blocks, block],
      }));
      toast.success(`Signed bookmark #${block.seq} into ML-DSA-65 chain`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save bookmark');
    }
  },

  clearSimSessions: async () => {
    try {
      const res = await api.clearSimulatorSessions();
      toast.success(`Deleted ${res.deleted_count} test session(s)`);
      await get().refreshSessions();
      const state = await api.getState();
      set({ runtime: state });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not clear test sessions');
    }
  },

  startSimulator: async (scenario = 'mixed_forensic') => {
    try {
      const state = await api.startSimulator(scenario, 250, get().runtime?.device_label);
      set({ runtime: state, frames: [], blocks: [], lastVerify: null, error: null });
      toast.info(`Stream started (${scenario.replace('_', ' ')})`);
      get().refreshSessions();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to start stream');
    }
  },

  stopAll: async () => {
    try {
      const state = await api.stopAll();
      set({ runtime: state });
      toast.success('Acquisition stopped');
      get().refreshSessions();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to stop');
    }
  },

  connectSerial: async (port, baud = 115200, deviceLabel) => {
    try {
      const state = await api.connectSerial(port, baud, deviceLabel);
      set({ runtime: state, frames: [], blocks: [], lastVerify: null, error: null });
      toast.success(`Connected to ESP32 on ${port}`);
      get().refreshSessions();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Serial connect failed';
      set({ error: msg });
      toast.error(msg);
    }
  },

  disconnectSerial: async () => {
    try {
      const state = await api.disconnectSerial();
      set({ runtime: state });
      toast.info('Serial port disconnected');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Disconnect failed');
    }
  },

  sendSerialCommand: async (command) => {
    try {
      await api.sendSerialCommand(command);
      toast.success(`Sent: ${command}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Command failed');
    }
  },

  startCalibration: async () => {
    try {
      await api.startCalibration();
      toast.info('Capturing baseline — keep target device idle for 5–10 seconds');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Calibration start failed');
    }
  },

  finishCalibration: async () => {
    try {
      const res = await api.finishCalibration();
      if (res.result) {
        toast.success(
          `Baseline locked: EM ${res.result.em_baseline_mv.toFixed(1)} mV, RF ${res.result.rf_baseline_hits.toFixed(1)} hits`,
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Calibration finish failed');
    }
  },

  verifyActiveChain: async () => {
    const sid = get().runtime?.active_session?.session_id;
    if (!sid) return null;
    try {
      const report = await api.verifySession(sid);
      set({ lastVerify: report });
      if (report.intact) {
        toast.success(`Chain verified: ${report.verified_blocks}/${report.total_blocks} ML-DSA-65 blocks intact`);
      } else {
        toast.error(`Tamper detected at block #${report.first_invalid_seq}`);
      }
      return report;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Verification failed');
      return null;
    }
  },

  saveThresholds: async (thresholds, fusionMode) => {
    try {
      const res = await api.updateThresholds(thresholds, fusionMode);
      set((s) => ({
        runtime: s.runtime
          ? {
              ...s.runtime,
              thresholds: res.thresholds,
              fusion_mode: res.fusion_mode,
              rf_model_available: res.rf_model_available,
            }
          : s.runtime,
      }));
      toast.success('Fusion parameters updated');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update thresholds');
    }
  },

  createNewSession: async (deviceLabel, notes = '') => {
    try {
      const res = await api.newSession(deviceLabel, notes);
      set((s) => ({
        runtime: s.runtime
          ? { ...s.runtime, device_label: deviceLabel, active_session: res.session }
          : s.runtime,
        frames: [],
        blocks: [],
        lastVerify: null,
      }));
      toast.success(`Opened session ${res.session.session_id}`);
      get().refreshSessions();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create session');
    }
  },

  rotatePqcKeys: async () => {
    try {
      const pqc = await api.rotateKeys();
      set((s) => ({
        runtime: s.runtime ? { ...s.runtime, pqc } : s.runtime,
        lastVerify: null,
      }));
      toast.success(`Rotated ML-DSA-65 keypair (${pqc.key_fingerprint})`);
      get().refreshSessions();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Key rotation failed');
    }
  },

  loadSession: async (sessionId) => {
    try {
      const [fr, ev] = await Promise.all([
        api.getSessionFrames(sessionId, 600),
        api.getSessionEvents(sessionId),
      ]);
      const meta = get().sessions.find((x) => x.session_id === sessionId);
      set((s) => ({
        frames: fr.frames,
        blocks: ev.blocks,
        lastVerify: null,
        runtime:
          s.runtime && meta
            ? { ...s.runtime, active_session: meta, device_label: meta.device_label }
            : s.runtime,
      }));
      toast.info(`Loaded ${sessionId} (${ev.blocks.length} signed events)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load session');
    }
  },
}));
