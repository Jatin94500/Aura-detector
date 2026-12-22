export function HardwareSchematic() {
  return (
    <svg
      viewBox="0 0 820 264"
      className="w-full h-auto border border-[#ECEEF2] rounded-[14px] bg-[#F6F7F8]"
      role="img"
      aria-label="AURA-TRACE zero-diode ESP32 hardware block diagram"
    >
      <defs>
        <marker id="arr" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
          <path d="M0,0 L7,3.5 L0,7 z" fill="#6B7280" />
        </marker>
      </defs>

      <g fontFamily="Google Sans, system-ui, sans-serif">
        <rect x="24" y="24" width="146" height="58" rx="10" fill="#FFFFFF" stroke="#2E8BFF" strokeWidth="1.4" />
        <text x="36" y="47" fontSize="12" fontWeight="600" fill="#111827">Copper Loop Probe</text>
        <text x="36" y="65" fontSize="11" fill="#6B7280">8–10 turns, ~2 cm dia</text>

        <rect x="206" y="24" width="150" height="58" rx="10" fill="#FFFFFF" stroke="#2E8BFF" strokeWidth="1.4" />
        <text x="218" y="47" fontSize="12" fontWeight="600" fill="#111827">LM358L (101× AC)</text>
        <text x="218" y="65" fontSize="11" fill="#6B7280">1.65 V bias · zero diode</text>

        <rect x="392" y="24" width="140" height="58" rx="10" fill="#FFFFFF" stroke="#D1D5DB" strokeWidth="1.3" />
        <text x="404" y="47" fontSize="12" fontWeight="600" fill="#111827">ADS1115 (16-bit)</text>
        <text x="404" y="65" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">I2C 0x48 · 860 SPS</text>

        <rect x="206" y="104" width="150" height="56" rx="10" fill="#FFFFFF" stroke="#B26BFF" strokeWidth="1.4" />
        <text x="218" y="127" fontSize="12" fontWeight="600" fill="#111827">MLX90614 IR</text>
        <text x="218" y="145" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">I2C 0x5A · 100 kHz</text>

        <rect x="392" y="104" width="140" height="56" rx="10" fill="#FFFFFF" stroke="#D1D5DB" strokeDasharray="4 3" strokeWidth="1.2" />
        <text x="404" y="127" fontSize="12" fontWeight="600" fill="#4B5563">SSD1306 (opt.)</text>
        <text x="404" y="145" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">I2C 0x3C · 128×64</text>

        <rect x="206" y="186" width="150" height="56" rx="10" fill="#FFFFFF" stroke="#8CE600" strokeWidth="1.6" />
        <text x="218" y="209" fontSize="12" fontWeight="600" fill="#111827">nRF24L01 (+10 µF)</text>
        <text x="218" y="227" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">SPI · 3.3V ONLY</text>

        <rect x="572" y="54" width="122" height="154" rx="12" fill="#F9E79F" stroke="#E5C95A" strokeWidth="1.2" />
        <text x="590" y="92" fontSize="13.5" fontWeight="700" fill="#1F1A0A">ESP32</text>
        <text x="590" y="110" fontSize="11" fill="#451A03">DevKitC-32E</text>
        <text x="590" y="138" fontSize="10.5" fill="#1F1A0A" fontFamily="Google Sans, system-ui, sans-serif">SDA: 21</text>
        <text x="590" y="154" fontSize="10.5" fill="#1F1A0A" fontFamily="Google Sans, system-ui, sans-serif">SCL: 22</text>
        <text x="590" y="170" fontSize="10.5" fill="#1F1A0A" fontFamily="Google Sans, system-ui, sans-serif">CE/CS: 4/5</text>
        <text x="590" y="186" fontSize="10.5" fill="#1F1A0A" fontFamily="Google Sans, system-ui, sans-serif">VSPI: 18/19/23</text>

        <rect x="724" y="76" width="76" height="108" rx="10" fill="#FFFFFF" stroke="#D1D5DB" strokeWidth="1.3" />
        <text x="738" y="116" fontSize="12" fontWeight="600" fill="#111827">Laptop</text>
        <text x="734" y="134" fontSize="10.5" fill="#6B7280">ONNX AI</text>
        <text x="734" y="150" fontSize="10.5" fill="#6B7280">ML-DSA</text>
        <text x="734" y="166" fontSize="10.5" fill="#6B7280">Web UI</text>
      </g>

      <g stroke="#6B7280" strokeWidth="1.3" fill="none" markerEnd="url(#arr)">
        <line x1="170" y1="53" x2="204" y2="53" />
        <line x1="356" y1="53" x2="390" y2="53" />
        <path d="M 532 53 L 552 53 L 552 86 L 570 86" />
        <path d="M 281 160 L 281 174 L 552 174 L 552 132 L 570 132" />
        <line x1="462" y1="160" x2="462" y2="173" strokeDasharray="3 3" markerEnd="none" />
        <path d="M 356 214 L 558 214 L 558 182 L 570 182" />
        <line x1="694" y1="130" x2="722" y2="130" />
      </g>
      <circle cx="462" cy="174" r="2.8" fill="#6B7280" />
      <text x="698" y="120" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">USB</text>
      <text x="364" y="45" fontSize="10.5" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">1kΩ</text>
      <text x="472" y="169" fontSize="10" fill="#6B7280" fontFamily="Google Sans, system-ui, sans-serif">I2C (21/22)</text>
    </svg>
  );
}
