"""Real NIST FIPS 204 ML-DSA-65 post-quantum signing and hash-chain verification.

Tries native liboqs-python (`oqs`) first; falls back to pure-Python `dilithium-py`
(`ML_DSA_65`) so Windows environments without C toolchains still perform genuine
FIPS 204 lattice-based keygen, signing, and verification.
"""

from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import KEY_ARCHIVE_PATH, KEYS_DIR
from .models import (
    BlockVerificationResult,
    ChainBlock,
    ChainVerificationReport,
    EventPayload,
    PqcStatus,
)

GENESIS_PREV_HASH = "0" * 64


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _canonical_json(data: Dict[str, Any]) -> bytes:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def compute_entry_hash(seq: int, prev_hash: str, payload: Dict[str, Any]) -> str:
    material = f"{seq}|{prev_hash}|".encode("utf-8") + _canonical_json(payload)
    return hashlib.sha256(material).hexdigest()


class _DilithiumPyBackend:
    name = "dilithium-py (pure Python FIPS 204)"
    algorithm = "ML-DSA-65"
    nist_standard = "FIPS 204"
    production_grade = False
    security_note = (
        "Genuine NIST FIPS 204 ML-DSA-65 mathematics via dilithium-py. "
        "Note: pure-Python implementation is not constant-time; use liboqs-python "
        "for production key custody against local side-channel attacks."
    )

    def __init__(self) -> None:
        from dilithium_py.ml_dsa import ML_DSA_65

        self._impl = ML_DSA_65

    def keygen(self) -> Tuple[bytes, bytes]:
        return self._impl.keygen()

    def sign(self, secret_key: bytes, message: bytes) -> bytes:
        return self._impl.sign(secret_key, message)

    def verify(self, public_key: bytes, message: bytes, signature: bytes) -> bool:
        try:
            return bool(self._impl.verify(public_key, message, signature))
        except Exception:
            return False


class _LibOqsBackend:
    name = "liboqs-python (native C FIPS 204)"
    algorithm = "ML-DSA-65"
    nist_standard = "FIPS 204"
    production_grade = True
    security_note = "Native liboqs implementation of NIST FIPS 204 ML-DSA-65."

    def __init__(self) -> None:
        import oqs  # type: ignore

        self._oqs = oqs

    def keygen(self) -> Tuple[bytes, bytes]:
        with self._oqs.Signature(self.algorithm) as signer:
            pk = signer.generate_keypair()
            sk = signer.export_secret_key()
            return bytes(pk), bytes(sk)

    def sign(self, secret_key: bytes, message: bytes) -> bytes:
        with self._oqs.Signature(self.algorithm, secret_key) as signer:
            return bytes(signer.sign(message))

    def verify(self, public_key: bytes, message: bytes, signature: bytes) -> bool:
        try:
            with self._oqs.Signature(self.algorithm) as verifier:
                return bool(verifier.verify(message, signature, public_key))
        except Exception:
            return False


def _load_backend():
    try:
        return _LibOqsBackend()
    except Exception:
        return _DilithiumPyBackend()


def detect_slh_dsa() -> Tuple[bool, str]:
    """Honestly detect whether a real FIPS 205 SLH-DSA / SPHINCS+ library is installed."""
    try:
        import pyspx  # type: ignore  # noqa: F401

        return True, "SLH-DSA available via pyspx"
    except Exception:
        pass
    try:
        import oqs  # type: ignore

        mechs = list(oqs.get_enabled_sig_mechanisms()) if hasattr(oqs, "get_enabled_sig_mechanisms") else []
        for mech in mechs:
            upper = str(mech).upper()
            if "SLH-DSA" in upper or "SPHINCS" in upper:
                return True, f"SLH-DSA available via liboqs ({mech})"
    except Exception:
        pass
    return False, "SLH-DSA (requires liboqs/pyspx)"


class PqcSigner:
    """Thread-safe ML-DSA-65 key manager, block signer, and hash-chain auditor."""

    def __init__(self, key_file: Optional[Path] = None, archive_file: Optional[Path] = None) -> None:
        self._lock = threading.Lock()
        self._backend = _load_backend()
        self._key_file = key_file or (KEYS_DIR / "mldsa65_keypair.json")
        if archive_file is not None:
            self._archive_file = archive_file
        elif key_file is not None:
            self._archive_file = self._key_file.parent / "public_key_archive.json"
        else:
            self._archive_file = KEY_ARCHIVE_PATH
        self._pk: bytes = b""
        self._sk: bytes = b""
        self._created_at_utc: str = ""
        self._key_archive: Dict[str, str] = {}
        self.slh_dsa_available, self.slh_dsa_status = detect_slh_dsa()
        self._load_archive_unlocked()
        self._load_or_create_keys()

    def _load_archive_unlocked(self) -> None:
        if not self._archive_file.exists():
            self._key_archive = {}
            return
        try:
            raw = json.loads(self._archive_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self._key_archive = {str(k): str(v) for k, v in raw.items()}
            else:
                self._key_archive = {}
        except Exception:
            self._key_archive = {}

    def _save_archive_unlocked(self) -> None:
        self._archive_file.parent.mkdir(parents=True, exist_ok=True)
        self._archive_file.write_text(
            json.dumps(self._key_archive, indent=2, sort_keys=True),
            encoding="utf-8",
        )

    def _archive_current_key_unlocked(self) -> None:
        fp = self.key_fingerprint
        pk_b64 = base64.b64encode(self._pk).decode("ascii")
        if self._key_archive.get(fp) != pk_b64:
            self._key_archive[fp] = pk_b64
        self._save_archive_unlocked()

    def _load_or_create_keys(self) -> None:
        if self._key_file.exists():
            try:
                raw = json.loads(self._key_file.read_text(encoding="utf-8"))
                if raw.get("algorithm") == self._backend.algorithm:
                    pk = base64.b64decode(raw["public_key_b64"])
                    sk = base64.b64decode(raw["secret_key_b64"])
                    probe = b"aura-trace-keycheck"
                    sig = self._backend.sign(sk, probe)
                    if self._backend.verify(pk, probe, sig):
                        self._pk = pk
                        self._sk = sk
                        self._created_at_utc = raw.get("created_at_utc", utc_now_iso())
                        self._archive_current_key_unlocked()
                        return
            except Exception:
                pass
        self._generate_and_save_unlocked()

    def _generate_and_save_unlocked(self) -> None:
        pk, sk = self._backend.keygen()
        self._pk = pk
        self._sk = sk
        self._created_at_utc = utc_now_iso()
        self._key_file.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "algorithm": self._backend.algorithm,
            "nist_standard": self._backend.nist_standard,
            "backend_name": self._backend.name,
            "created_at_utc": self._created_at_utc,
            "key_fingerprint": self.key_fingerprint,
            "public_key_b64": base64.b64encode(self._pk).decode("ascii"),
            "secret_key_b64": base64.b64encode(self._sk).decode("ascii"),
        }
        self._key_file.write_text(json.dumps(record, indent=2), encoding="utf-8")
        self._archive_current_key_unlocked()

    def get_archived_public_key_b64(self, key_fingerprint: str) -> Optional[str]:
        with self._lock:
            if key_fingerprint == self.key_fingerprint:
                return base64.b64encode(self._pk).decode("ascii")
            return self._key_archive.get(key_fingerprint)

    def _lookup_public_key(self, key_fingerprint: str) -> Optional[bytes]:
        with self._lock:
            if key_fingerprint == self.key_fingerprint:
                return self._pk
            pk_b64 = self._key_archive.get(key_fingerprint)
        if not pk_b64:
            return None
        try:
            return base64.b64decode(pk_b64)
        except Exception:
            return None

    def rotate_keys(self) -> PqcStatus:
        with self._lock:
            self._generate_and_save_unlocked()
        return self.status()

    @property
    def key_fingerprint(self) -> str:
        return hashlib.sha256(self._pk).hexdigest()[:16]

    @property
    def public_key_b64(self) -> str:
        return base64.b64encode(self._pk).decode("ascii")

    @property
    def algorithm(self) -> str:
        return self._backend.algorithm

    def status(self) -> PqcStatus:
        pk_b64 = self.public_key_b64
        return PqcStatus(
            algorithm=self._backend.algorithm,
            nist_standard=self._backend.nist_standard,
            backend_name=self._backend.name,
            production_grade=self._backend.production_grade,
            security_note=self._backend.security_note,
            key_fingerprint=self.key_fingerprint,
            public_key_bytes=len(self._pk),
            public_key_preview=f"{pk_b64[:24]}...{pk_b64[-16:]}",
            created_at_utc=self._created_at_utc,
            slh_dsa_available=self.slh_dsa_available,
            slh_dsa_status=self.slh_dsa_status,
        )

    def sign_bytes(self, data: bytes) -> Dict[str, str]:
        digest_hex = hashlib.sha256(data).hexdigest()
        digest_bytes = bytes.fromhex(digest_hex)
        with self._lock:
            sig = self._backend.sign(self._sk, digest_bytes)
            fp = self.key_fingerprint
            alg = self._backend.algorithm
        return {
            "digest_sha256": digest_hex,
            "signature_b64": base64.b64encode(sig).decode("ascii"),
            "algorithm": alg,
            "key_fingerprint": fp,
            "signed_at_utc": utc_now_iso(),
        }

    def sign_event(self, seq: int, prev_hash: str, payload: EventPayload) -> ChainBlock:
        payload_dict = payload.model_dump()
        entry_hash = compute_entry_hash(seq, prev_hash, payload_dict)
        msg_bytes = bytes.fromhex(entry_hash)
        with self._lock:
            sig = self._backend.sign(self._sk, msg_bytes)
            fp = self.key_fingerprint
            alg = self._backend.algorithm
        return ChainBlock(
            seq=seq,
            prev_hash=prev_hash,
            entry_hash=entry_hash,
            payload=payload,
            algorithm=alg,
            signature_b64=base64.b64encode(sig).decode("ascii"),
            key_fingerprint=fp,
            signed_at_utc=utc_now_iso(),
        )

    def verify_single_block(
        self,
        block: ChainBlock,
        prev_hash_expected: str,
        public_key_b64: Optional[str] = None,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        reason: Optional[str] = None
        if block.prev_hash != prev_hash_expected:
            reason = "prev_hash_broken: chain linkage does not match expected_prev_hash"
        else:
            recomputed = compute_entry_hash(block.seq, block.prev_hash, block.payload.model_dump())
            if recomputed != block.entry_hash:
                reason = "hash_mismatch: event payload or metadata altered after signing"
            else:
                pk: Optional[bytes]
                if public_key_b64:
                    try:
                        pk = base64.b64decode(public_key_b64)
                    except Exception as exc:
                        pk = None
                        reason = f"public_key_decode_error: {exc}"
                else:
                    pk = self._lookup_public_key(block.key_fingerprint)
                    if pk is None:
                        reason = f"unknown_key_fingerprint: {block.key_fingerprint} not found in public key archive"
                if reason is None and pk is not None:
                    try:
                        sig = base64.b64decode(block.signature_b64)
                        msg = bytes.fromhex(block.entry_hash)
                        with self._lock:
                            ok = self._backend.verify(pk, msg, sig)
                        if not ok:
                            reason = "invalid_pqc_signature: ML-DSA-65 verification failed"
                    except Exception as exc:
                        reason = f"signature_decode_error: {exc}"
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        return {
            "valid": reason is None,
            "reason": reason,
            "latency_ms": latency_ms,
        }

    def verify_chain(
        self,
        session_id: str,
        blocks: List[ChainBlock],
        public_key_b64: Optional[str] = None,
    ) -> ChainVerificationReport:
        explicit_pk: Optional[bytes] = None
        if public_key_b64:
            explicit_pk = base64.b64decode(public_key_b64)
            expected_fp = hashlib.sha256(explicit_pk).hexdigest()[:16]
        else:
            fps = {b.key_fingerprint for b in blocks}
            expected_fp = next(iter(fps)) if len(fps) == 1 else self.key_fingerprint

        results: List[BlockVerificationResult] = []
        first_invalid_seq: Optional[int] = None
        first_invalid_reason: Optional[str] = None
        expected_prev = GENESIS_PREV_HASH
        verified_count = 0

        for idx, block in enumerate(blocks, start=1):
            reason: Optional[str] = None
            if block.seq != idx:
                reason = f"sequence_gap: expected {idx}, got {block.seq}"
            elif block.prev_hash != expected_prev:
                reason = "prev_hash_broken: chain linkage does not match prior entry_hash"
            else:
                recomputed = compute_entry_hash(block.seq, block.prev_hash, block.payload.model_dump())
                if recomputed != block.entry_hash:
                    reason = "hash_mismatch: event payload or metadata altered after signing"
                else:
                    pk = explicit_pk if explicit_pk is not None else self._lookup_public_key(block.key_fingerprint)
                    if pk is None:
                        reason = f"unknown_key_fingerprint: {block.key_fingerprint} not found in public key archive"
                    else:
                        try:
                            sig = base64.b64decode(block.signature_b64)
                            msg = bytes.fromhex(block.entry_hash)
                            with self._lock:
                                ok = self._backend.verify(pk, msg, sig)
                            if not ok:
                                reason = "invalid_pqc_signature: ML-DSA-65 verification failed"
                        except Exception as exc:
                            reason = f"signature_decode_error: {exc}"

            valid = reason is None
            if valid:
                verified_count += 1
            elif first_invalid_seq is None:
                first_invalid_seq = block.seq
                first_invalid_reason = reason

            results.append(
                BlockVerificationResult(
                    seq=block.seq,
                    event_id=block.payload.event_id,
                    valid=valid,
                    reason=reason,
                )
            )
            expected_prev = block.entry_hash

        return ChainVerificationReport(
            session_id=session_id,
            algorithm=self._backend.algorithm,
            pqc_backend=self._backend.name,
            key_fingerprint=expected_fp,
            total_blocks=len(blocks),
            verified_blocks=verified_count,
            intact=(first_invalid_seq is None),
            first_invalid_seq=first_invalid_seq,
            first_invalid_reason=first_invalid_reason,
            checked_at_utc=utc_now_iso(),
            results=results,
        )
