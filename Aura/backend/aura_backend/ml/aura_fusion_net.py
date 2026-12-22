"""Multi-Branch 1D-CNN + BiLSTM with dynamic Attention Fusion (`AuraFusionNet`).

Input shapes (3.0 s window @ 10 Hz = 30 timesteps):
  - em: (B, 1, 30)  normalized near-field EM peak-to-peak voltage
  - rf: (B, 1, 30)  normalized nRF24L01 2.4 GHz RPD hits
  - th: (B, 2, 30)  [normalized raw temp_c, normalized delta_temp from window start]

Outputs:
  - logits:       (B, 4) class logits [Idle, Screen Wake, Network Burst, High Processing]
  - attn_weights: (B, 3) softmax modality weights [w_em, w_rf, w_thermal]
"""

from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F


class AuraFusionNet(nn.Module):
    def __init__(self, num_classes: int = 4) -> None:
        super().__init__()
        # Branch 1: EM 1D-CNN (sharp backlight/driver transients & switching ripples)
        self.em_branch = nn.Sequential(
            nn.Conv1d(1, 32, kernel_size=3, padding=1),
            nn.BatchNorm1d(32),
            nn.ReLU(),
            nn.Conv1d(32, 64, kernel_size=5, padding=2),
            nn.BatchNorm1d(64),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
        )
        # Branch 2: RF 1D-CNN (2.4 GHz packet burst clusters)
        self.rf_branch = nn.Sequential(
            nn.Conv1d(1, 32, kernel_size=3, padding=1),
            nn.BatchNorm1d(32),
            nn.ReLU(),
            nn.Conv1d(32, 64, kernel_size=5, padding=2),
            nn.BatchNorm1d(64),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
        )
        # Branch 3: Thermal BiLSTM (slow, sustained ΔT/Δt heating slopes)
        self.th_lstm = nn.LSTM(
            input_size=2,
            hidden_size=32,
            num_layers=1,
            batch_first=True,
            bidirectional=True,
        )

        # Modality Attention Gate (dynamically weights EM, RF, Thermal per window)
        self.attn_fc = nn.Sequential(
            nn.Linear(64 * 3, 64),
            nn.Tanh(),
            nn.Linear(64, 3),
        )
        self.classifier = nn.Sequential(
            nn.Linear(64 * 3, 96),
            nn.ReLU(),
            nn.Dropout(0.3),
            nn.Linear(96, num_classes),
        )

    def forward(self, em: torch.Tensor, rf: torch.Tensor, th: torch.Tensor):
        f_em = self.em_branch(em)                       # (B, 64)
        f_rf = self.rf_branch(rf)                       # (B, 64)
        th_out, _ = self.th_lstm(th.transpose(1, 2))    # (B, 30, 64)
        f_th = th_out[:, -1, :]                         # (B, 64)

        concat = torch.cat([f_em, f_rf, f_th], dim=1)   # (B, 192)
        weights = F.softmax(self.attn_fc(concat), dim=1)  # (B, 3)

        fused = torch.cat(
            [
                f_em * weights[:, 0:1],
                f_rf * weights[:, 1:2],
                f_th * weights[:, 2:3],
            ],
            dim=1,
        )
        logits = self.classifier(fused)
        return logits, weights
