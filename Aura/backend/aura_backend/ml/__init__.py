"""PyTorch AuraFusionNet (Multi-Branch 1D-CNN + BiLSTM + Attention Fusion) and ONNX runtime."""

CLASSES = ["Idle / Standby", "Screen Wake", "Network Burst", "High Processing"]
SHORT_CLASSES = ["Idle", "Screen Wake", "Network Burst", "High Processing"]
FS_HZ = 10
WIN_LEN = 30  # 3.0 s @ 10 Hz
