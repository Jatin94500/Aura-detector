export type SourceMode = 'idle' | 'serial' | 'simulator';
export type EventLabel =
  | 'Idle / Standby'
  | 'Screen Wake'
  | 'Network Burst'
  | 'High Processing'
  | 'Investigator Bookmark';
export type FusionMode = 'onnx_fusion' | 'hybrid_rules' | 'random_forest';
export type NavRoute = 'home' | 'dashboard' | 'acquisition' | 'events' | 'analysis' | 'reports' | 'settings';

export interface SensorHealth {
  ads1115: boolean;
  mlx90614: boolean;
  nrf24l01: boolean;
  oled_ssd1306: boolean;
}

export interface TelemetryFrame {
  seq: number;
  ts_utc: string;
  ts_ms: number;
  source: SourceMode;
  em_pp_mv: number;
  em_rms_mv: number;
  em_dc_mv: number;
  rf_hits: number;
  rf_active_ch: number;
  rf_peak_ch: number;
  rf_bins: number[];
  rf_spectrum_125?: number[];
  temp_c: number | null;
  amb_c: number | null;
  em_baseline_mv: number;
  em_z: number;
  em_delta_mv: number;
  rf_baseline_hits: number;
  rf_z: number;
  thermal_slope_c_s: number;
  thermal_delta_c: number;
  active_state: EventLabel;
  attention?: ModalityContribution | null;
  class_probs?: Record<string, number> | null;
  inference_ms?: number | null;
  ground_truth?: string | null;
  sensors: SensorHealth;
  raw_line?: string | null;
}

export interface ModalityContribution {
  em: number;
  rf: number;
  thermal: number;
}

export interface EventPayload {
  event_id: string;
  session_id: string;
  device_label: string;
  ts_utc: string;
  label: EventLabel;
  confidence: number;
  source: SourceMode;
  duration_s: number;
  em_pp_mv: number;
  em_delta_mv: number;
  em_z: number;
  rf_hits: number;
  rf_peak_ch: number;
  temp_c: number | null;
  thermal_slope_c_s: number;
  contributions: ModalityContribution;
  classifier: string;
  inference_ms?: number | null;
  notes: string;
}

export interface ChainBlock {
  seq: number;
  prev_hash: string;
  entry_hash: string;
  payload: EventPayload;
  algorithm: string;
  signature_b64: string;
  key_fingerprint: string;
  signed_at_utc: string;
}

export interface BlockVerificationResult {
  seq: number;
  event_id: string;
  valid: boolean;
  reason?: string | null;
}

export interface ChainVerificationReport {
  session_id: string;
  algorithm: string;
  pqc_backend: string;
  key_fingerprint: string;
  total_blocks: number;
  verified_blocks: number;
  intact: boolean;
  first_invalid_seq?: number | null;
  first_invalid_reason?: string | null;
  checked_at_utc: string;
  results: BlockVerificationResult[];
}

export interface SessionMeta {
  session_id: string;
  device_label: string;
  source: SourceMode;
  started_at_utc: string;
  ended_at_utc?: string | null;
  frame_count: number;
  event_count: number;
  key_fingerprint: string;
  algorithm: string;
  notes: string;
}

export interface PqcStatus {
  algorithm: string;
  nist_standard: string;
  backend_name: string;
  production_grade: boolean;
  slh_dsa_available?: boolean;
  security_note: string;
  key_fingerprint: string;
  public_key_bytes: number;
  public_key_preview: string;
  created_at_utc: string;
}

export interface SingleVerifyResult {
  valid: boolean;
  reason?: string | null;
  latency_ms: number;
  algorithm?: string;
  key_fingerprint?: string;
}

export interface SealResult {
  session_id: string;
  algorithm: string;
  digest_sha256: string;
  signature_b64: string;
  key_fingerprint: string;
  signed_at_utc: string;
  included_sections: string[];
  pinned_seqs: number[];
}

export interface SerialPortInfo {
  device: string;
  description: string;
  hwid: string;
}

export interface CalibrationResult {
  samples: number;
  em_baseline_mv: number;
  em_std_mv: number;
  rf_baseline_hits: number;
  rf_std_hits: number;
  temp_baseline_c: number;
}

export interface RuntimeState {
  source: SourceMode;
  device_label: string;
  serial_connected: boolean;
  serial_port: string | null;
  serial_baud: number;
  simulator_running: boolean;
  simulator_scenario: 'mixed_forensic' | 'idle_baseline' | 'burst_stress';
  calibrating: boolean;
  calibration_result: CalibrationResult | null;
  fusion_mode: FusionMode;
  onnx_model_available?: boolean;
  rf_model_available: boolean;
  recording?: boolean;
  record_device?: string;
  record_label_idx?: number;
  record_windows_saved?: number;
  thresholds: Record<string, number>;
  last_error: string | null;
  active_session: SessionMeta;
  last_frame: TelemetryFrame | null;
  pqc: PqcStatus;
}

export interface FusionModelMetrics {
  model_name: string;
  architecture: string;
  provenance: 'synthetic_physics' | 'custom_hardware_csv' | string;
  dataset_csv: string;
  trained_at_utc: string;
  param_count: number;
  onnx_size_kb: number;
  avg_latency_ms: number;
  window_len: number;
  fs_hz: number;
  epochs: number;
  train_devices: string[];
  val_devices: string[];
  test_devices: string[];
  train_windows: number;
  val_windows: number;
  test_windows: number;
  best_val_accuracy: number;
  test_accuracy: number;
  classes: string[];
  per_class: Record<string, { precision: number; recall: number; f1: number; support: number }>;
  confusion_matrix: number[][];
  mean_attention: Record<string, { em: number; rf: number; thermal: number }>;
  history: Array<{ epoch: number; loss: number; val_acc: number }>;
}
