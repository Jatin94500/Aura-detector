"""Verification tests for PQC hash chain, fusion engine, and serial parser."""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path

from aura_backend.fusion import FusionEngine
from aura_backend.models import EventPayload, ModalityContribution, SensorHealth, TelemetryFrame
from aura_backend.pqc_signer import GENESIS_PREV_HASH, PqcSigner, utc_now_iso
from aura_backend.serial_reader import parse_serial_line
from aura_backend.simulator import HardwareSimulator
from aura_backend.storage import AuraStorage


def _sample_payload(event_id: str, label: str = "Screen Wake") -> EventPayload:
    return EventPayload(
        event_id=event_id,
        session_id="SES-TEST01",
        device_label="Test Phone",
        ts_utc=utc_now_iso(),
        label=label,  # type: ignore
        confidence=0.88,
        source="serial",
        duration_s=1.5,
        em_pp_mv=118.4,
        em_delta_mv=96.2,
        em_z=6.1,
        rf_hits=4,
        rf_peak_ch=12,
        temp_c=29.45,
        thermal_slope_c_s=0.004,
        contributions=ModalityContribution(em=0.84, rf=0.11, thermal=0.05),
        classifier="hybrid_rules_v1",
        notes="test",
    )


class BackendTests(unittest.TestCase):
    def test_pqc_chain_sign_verify_and_tamper_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            signer = PqcSigner(key_file=Path(tmp) / "kp.json")
            b1 = signer.sign_event(1, GENESIS_PREV_HASH, _sample_payload("EV-1"))
            b2 = signer.sign_event(2, b1.entry_hash, _sample_payload("EV-2", "Network Burst"))

            ok_report = signer.verify_chain("SES-TEST01", [b1, b2])
            self.assertTrue(ok_report.intact)
            self.assertEqual(ok_report.verified_blocks, 2)

            tampered = copy.deepcopy([b1, b2])
            tampered[0].payload.em_pp_mv = 19.0
            bad_report = signer.verify_chain("SES-TEST01", tampered)
            self.assertFalse(bad_report.intact)
            self.assertEqual(bad_report.first_invalid_seq, 1)
            self.assertIn("hash_mismatch", bad_report.first_invalid_reason or "")

            broken_link = copy.deepcopy([b1, b2])
            broken_link[1].prev_hash = "f" * 64
            bad_link_report = signer.verify_chain("SES-TEST01", broken_link)
            self.assertFalse(bad_link_report.intact)
            self.assertEqual(bad_link_report.first_invalid_seq, 2)
            self.assertIn("prev_hash_broken", bad_link_report.first_invalid_reason or "")

    def test_serial_parser_json_and_csv(self) -> None:
        ndjson = (
            '{"type":"frame","seq":7,"t":1200,"em_pp":84.5,"em_rms":29.1,'
            '"em_dc":1649.2,"rf_hits":16,"rf_ch":8,"rf_peak_ch":37,'
            '"rf_bins":[0,1,2,0,0,0,0,5,3,0,0,0,4,1,0,0,0,0,0,0,0,0,0,0,0],'
            '"temp_c":30.12,"amb_c":26.05,"i2c":{"ads":true,"mlx":true,"oled":false},"nrf":true}'
        )
        f1 = parse_serial_line(ndjson, fallback_seq=1)
        self.assertIsNotNone(f1)
        assert f1 is not None
        self.assertEqual(f1.seq, 7)
        self.assertAlmostEqual(f1.em_pp_mv, 84.5)
        self.assertEqual(f1.rf_peak_ch, 37)
        self.assertTrue(f1.sensors.ads1115)
        self.assertFalse(f1.sensors.oled_ssd1306)

        csv_line = "1500,62.30,19,31.40"
        f2 = parse_serial_line(csv_line, fallback_seq=2)
        self.assertIsNotNone(f2)
        assert f2 is not None
        self.assertAlmostEqual(f2.em_pp_mv, 62.3)
        self.assertEqual(f2.rf_hits, 19)
        self.assertAlmostEqual(f2.temp_c or 0.0, 31.4)

    def test_fusion_detects_screen_wake_and_network_burst(self) -> None:
        engine = FusionEngine()
        engine.set_thresholds({}, mode="hybrid_rules")
        # Seed baseline with 25 idle samples
        for i in range(25):
            idle = TelemetryFrame(
                seq=i,
                ts_utc=utc_now_iso(),
                ts_ms=i * 250,
                source="simulator",
                em_pp_mv=18.0 + (i % 3),
                rf_hits=2,
                temp_c=28.0,
                sensors=SensorHealth(ads1115=True, mlx90614=True, nrf24l01=True),
            )
            _, ev = engine.process_frame(idle, "S1", "D1")
            self.assertIsNone(ev)

        wake = TelemetryFrame(
            seq=26,
            ts_utc=utc_now_iso(),
            ts_ms=26 * 250,
            source="simulator",
            em_pp_mv=125.0,
            rf_hits=2,
            temp_c=28.0,
        )
        _, ev_wake = engine.process_frame(wake, "S1", "D1")
        self.assertIsNotNone(ev_wake)
        assert ev_wake is not None
        self.assertEqual(ev_wake.label, "Screen Wake")

        burst = TelemetryFrame(
            seq=30,
            ts_utc=utc_now_iso(),
            ts_ms=30 * 250,
            source="simulator",
            em_pp_mv=52.0,
            rf_hits=28,
            rf_peak_ch=37,
            temp_c=28.1,
        )
        _, ev_burst = engine.process_frame(burst, "S1", "D1")
        self.assertIsNotNone(ev_burst)
        assert ev_burst is not None
        self.assertEqual(ev_burst.label, "Network Burst")

    def test_serial_parser_kv_format(self) -> None:
        frame = parse_serial_line("EM:142,RF:18,TEMP:31.45", fallback_seq=9)
        self.assertIsNotNone(frame)
        assert frame is not None
        self.assertEqual(frame.seq, 9)
        self.assertEqual(frame.source, "serial")
        self.assertAlmostEqual(frame.em_pp_mv, 142.0)
        self.assertEqual(frame.rf_hits, 18)
        self.assertAlmostEqual(frame.temp_c or 0.0, 31.45)
        self.assertTrue(frame.sensors.ads1115)
        self.assertTrue(frame.sensors.mlx90614)
        self.assertTrue(frame.sensors.nrf24l01)

        # Case-insensitive with whitespace and missing temp
        frame_na = parse_serial_line("em: 99.5, rf: 4, temp: N/A", fallback_seq=10)
        self.assertIsNotNone(frame_na)
        assert frame_na is not None
        self.assertAlmostEqual(frame_na.em_pp_mv, 99.5)
        self.assertEqual(frame_na.rf_hits, 4)
        self.assertIsNone(frame_na.temp_c)
        self.assertFalse(frame_na.sensors.mlx90614)

        self.assertIsNone(parse_serial_line("EM:bad,RF:18,TEMP:31.45", fallback_seq=11))

    def test_serial_parser_aura_trace_125ch_csv(self) -> None:
        self.assertIsNone(parse_serial_line("# AURA-TRACE boot header", fallback_seq=1))
        self.assertIsNone(parse_serial_line("ms,em,rf,temp,spectrum", fallback_seq=2))

        spec = ["0"] * 125
        spec[12] = "3"
        spec[37] = "5"
        spec[38] = "4"
        spec_str = "".join(spec)
        line = f"12500,148.6,12,30.72,{spec_str}"

        frame = parse_serial_line(line, fallback_seq=12)
        self.assertIsNotNone(frame)
        assert frame is not None
        self.assertEqual(frame.seq, 12)
        self.assertAlmostEqual(frame.em_pp_mv, 148.6)
        self.assertEqual(frame.rf_hits, 12)
        self.assertAlmostEqual(frame.temp_c or 0.0, 30.72)
        self.assertEqual(len(frame.rf_spectrum_125), 125)
        self.assertEqual(frame.rf_spectrum_125[37], 5)
        self.assertEqual(frame.rf_active_ch, 3)
        self.assertEqual(frame.rf_peak_ch, 37)
        self.assertEqual(len(frame.rf_bins), 25)
        self.assertEqual(frame.rf_bins[7], 9)  # ch 35..39 => 5 + 4

        # Invalid spectrum length falls through or returns None cleanly (non-numeric 5th col)
        bad_spec = "12500,148.6,12,30.72," + ("0" * 100)
        f_legacy = parse_serial_line(bad_spec, fallback_seq=13)
        self.assertIsNotNone(f_legacy)
        assert f_legacy is not None
        self.assertEqual(sum(f_legacy.rf_spectrum_125), 0)

    def test_bookmark_signing_and_jsonl_mirror(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            signer = PqcSigner(key_file=tmp_path / "kp.json")
            storage = AuraStorage(db_path=tmp_path / "test.sqlite3")
            try:
                sess = storage.create_session(
                    session_id="SES-BM01",
                    device_label="Test Target",
                    source="serial",
                    key_fingerprint=signer.key_fingerprint,
                    algorithm=signer.algorithm,
                    case_id="CASE-42",
                    device_type="Android",
                    probe_distance="1.5 cm",
                )
                self.assertEqual(sess.case_id, "CASE-42")
                self.assertEqual(sess.device_type, "Android")
                self.assertEqual(sess.probe_distance, "1.5 cm")

                payload = _sample_payload("BM-1", label="Investigator Bookmark")
                payload.classifier = "manual_investigator"
                payload.confidence = 1.0
                payload.notes = "Screen unlocked manually by investigator"
                block = signer.sign_event(1, GENESIS_PREV_HASH, payload)
                storage.append_block("SES-BM01", block)

                report = signer.verify_chain("SES-BM01", storage.get_blocks("SES-BM01"))
                self.assertTrue(report.intact)
                self.assertEqual(report.verified_blocks, 1)

                jsonl_path = storage.chain_jsonl_path("SES-BM01")
                self.assertTrue(jsonl_path.exists())
                lines = jsonl_path.read_text(encoding="utf-8").strip().splitlines()
                self.assertEqual(len(lines), 1)
                mirrored = json.loads(lines[0])
                self.assertEqual(mirrored["payload"]["label"], "Investigator Bookmark")
                self.assertEqual(mirrored["payload"]["notes"], "Screen unlocked manually by investigator")
                self.assertEqual(mirrored["entry_hash"], block.entry_hash)
            finally:
                storage.close()

    def test_key_archive_verification_after_rotation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kp_file = Path(tmp) / "kp.json"
            archive_file = Path(tmp) / "public_key_archive.json"
            signer = PqcSigner(key_file=kp_file, archive_file=archive_file)
            fp1 = signer.key_fingerprint
            b1 = signer.sign_event(1, GENESIS_PREV_HASH, _sample_payload("EV-OLD"))

            signer.rotate_keys()
            fp2 = signer.key_fingerprint
            self.assertNotEqual(fp1, fp2)
            b2 = signer.sign_event(2, b1.entry_hash, _sample_payload("EV-NEW", "Network Burst"))

            archive = json.loads(archive_file.read_text(encoding="utf-8"))
            self.assertIn(fp1, archive)
            self.assertIn(fp2, archive)

            # Reload a brand-new signer instance to ensure archive persisted across restarts
            reloaded = PqcSigner(key_file=kp_file, archive_file=archive_file)
            old_only = reloaded.verify_chain("SES-OLD", [b1])
            self.assertTrue(old_only.intact)
            self.assertEqual(old_only.verified_blocks, 1)

            mixed = reloaded.verify_chain("SES-MIXED", [b1, b2])
            self.assertTrue(mixed.intact)
            self.assertEqual(mixed.verified_blocks, 2)

            # Single-block verification with old key after rotation
            single = reloaded.verify_single_block(b1, GENESIS_PREV_HASH)
            self.assertTrue(single["valid"])
            self.assertIsNone(single["reason"])

    def test_verify_single_block_timing_and_sign_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            signer = PqcSigner(key_file=Path(tmp) / "kp.json")
            b1 = signer.sign_event(1, GENESIS_PREV_HASH, _sample_payload("EV-S1"))

            ok = signer.verify_single_block(b1, GENESIS_PREV_HASH)
            self.assertTrue(ok["valid"])
            self.assertIsNone(ok["reason"])
            self.assertIsInstance(ok["latency_ms"], float)
            self.assertGreaterEqual(ok["latency_ms"], 0.0)

            bad_prev = signer.verify_single_block(b1, "a" * 64)
            self.assertFalse(bad_prev["valid"])
            self.assertIn("prev_hash_broken", bad_prev["reason"] or "")

            tampered = copy.deepcopy(b1)
            tampered.payload.notes = "tampered"
            bad_hash = signer.verify_single_block(tampered, GENESIS_PREV_HASH)
            self.assertFalse(bad_hash["valid"])
            self.assertIn("hash_mismatch", bad_hash["reason"] or "")

            data = b'{"report":"aura-trace"}'
            sig_info = signer.sign_bytes(data)
            self.assertEqual(sig_info["digest_sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(sig_info["algorithm"], "ML-DSA-65")
            self.assertEqual(sig_info["key_fingerprint"], signer.key_fingerprint)
            self.assertIn("signed_at_utc", sig_info)
            pk = base64.b64decode(signer.public_key_b64)
            sig = base64.b64decode(sig_info["signature_b64"])
            self.assertTrue(signer._backend.verify(pk, bytes.fromhex(sig_info["digest_sha256"]), sig))

            status = signer.status()
            self.assertFalse(status.slh_dsa_available)
            self.assertEqual(status.slh_dsa_status, "SLH-DSA (requires liboqs/pyspx)")

    def test_storage_migration_and_delete_simulator_sessions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            db_path = tmp_path / "legacy.sqlite3"
            # Seed pre-migration sessions table without case_id / device_type / probe_distance
            conn = sqlite3.connect(str(db_path))
            conn.execute(
                """
                CREATE TABLE sessions (
                    session_id TEXT PRIMARY KEY,
                    device_label TEXT NOT NULL,
                    source TEXT NOT NULL,
                    started_at_utc TEXT NOT NULL,
                    ended_at_utc TEXT,
                    key_fingerprint TEXT NOT NULL,
                    algorithm TEXT NOT NULL,
                    notes TEXT DEFAULT ''
                )
                """
            )
            conn.commit()
            conn.close()

            signer = PqcSigner(key_file=tmp_path / "kp.json")
            storage = AuraStorage(db_path=db_path)
            try:
                storage.create_session("SES-SIM1", "Sim", "simulator", signer.key_fingerprint, signer.algorithm)
                storage.create_session(
                    "SES-SER1",
                    "Real",
                    "serial",
                    signer.key_fingerprint,
                    signer.algorithm,
                    case_id="C-99",
                )
                storage.append_frame(
                    "SES-SIM1",
                    TelemetryFrame(seq=1, ts_utc=utc_now_iso(), ts_ms=100, source="simulator", em_pp_mv=100.0),
                )
                storage.append_block("SES-SIM1", signer.sign_event(1, GENESIS_PREV_HASH, _sample_payload("EV-SIM")))
                storage.append_block("SES-SER1", signer.sign_event(1, GENESIS_PREV_HASH, _sample_payload("EV-SER")))

                self.assertTrue(storage.chain_jsonl_path("SES-SIM1").exists())
                self.assertTrue(storage.chain_jsonl_path("SES-SER1").exists())

                deleted = storage.delete_simulator_sessions()
                self.assertEqual(deleted, 1)
                self.assertFalse(storage.chain_jsonl_path("SES-SIM1").exists())
                self.assertTrue(storage.chain_jsonl_path("SES-SER1").exists())
                self.assertIsNone(storage.get_session("SES-SIM1"))
                kept = storage.get_session("SES-SER1")
                self.assertIsNotNone(kept)
                assert kept is not None
                self.assertEqual(kept.case_id, "C-99")
            finally:
                storage.close()

    def test_simulator_inject_event(self) -> None:
        frames = []
        sim = HardwareSimulator(on_frame=frames.append)
        with self.assertRaises(ValueError):
            sim.inject_event("Not A Real Label")
        sim.start(scenario="idle_baseline", interval_ms=80)
        try:
            sim.inject_event("Network Burst", duration_s=2.0)
            time.sleep(0.35)
        finally:
            sim.stop()
        self.assertTrue(any(f.ground_truth == "Network Burst" for f in frames))

    def test_concurrent_sign_and_verify_thread_safe(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            signer = PqcSigner(key_file=Path(tmp) / "kp.json")
            blocks = []
            prev = GENESIS_PREV_HASH
            for seq in range(1, 6):
                b = signer.sign_event(seq, prev, _sample_payload(f"EV-C{seq}"))
                blocks.append(b)
                prev = b.entry_hash

            errors = []

            def sign_worker() -> None:
                local_prev = prev
                for seq in range(6, 20):
                    try:
                        b = signer.sign_event(seq, local_prev, _sample_payload(f"EV-W{seq}"))
                        local_prev = b.entry_hash
                    except Exception as exc:
                        errors.append(f"sign:{exc}")

            def verify_worker() -> None:
                for _ in range(8):
                    try:
                        rep = signer.verify_chain("SES-CONC", blocks)
                        if not rep.intact:
                            errors.append(f"chain:{rep.first_invalid_seq}:{rep.first_invalid_reason}")
                        single = signer.verify_single_block(blocks[0], GENESIS_PREV_HASH)
                        if not single["valid"]:
                            errors.append(f"single:{single['reason']}")
                    except Exception as exc:
                        errors.append(f"verify:{exc}")

            t1 = threading.Thread(target=sign_worker)
            t2 = threading.Thread(target=verify_worker)
            t1.start()
            t2.start()
            t1.join(timeout=15)
            t2.join(timeout=15)
            self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
