import sys
from types import SimpleNamespace

import pytest

from finetune.train_lora import pick_device

BF16 = object()
FP16 = object()
FP32 = object()


def _torch(*, cuda: bool, major: int = 0, mps: bool = False) -> SimpleNamespace:
    def is_bf16_supported(including_emulation: bool = True) -> bool:
        # Like PyTorch: a pre-Ampere card counts as supported when it can only emulate bf16.
        return major >= 8 or including_emulation

    return SimpleNamespace(
        bfloat16=BF16,
        float16=FP16,
        float32=FP32,
        cuda=SimpleNamespace(
            is_available=lambda: cuda,
            get_device_capability=lambda device=None: (major, 5),
            is_bf16_supported=is_bf16_supported,
        ),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps)),
    )


def test_a_t4_trains_in_fp16_not_emulated_bf16(monkeypatch: pytest.MonkeyPatch) -> None:
    # A T4 is compute capability 7.5: bf16 there is emulated and slow.
    monkeypatch.setitem(sys.modules, "torch", _torch(cuda=True, major=7))
    assert pick_device() == ("cuda", FP16)


def test_an_ampere_card_trains_in_bf16(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", _torch(cuda=True, major=8))
    assert pick_device() == ("cuda", BF16)


def test_a_mac_trains_in_bf16_on_mps(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", _torch(cuda=False, mps=True))
    assert pick_device() == ("mps", BF16)


def test_no_gpu_falls_back_to_fp32_on_the_cpu(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", _torch(cuda=False))
    assert pick_device() == ("cpu", FP32)
