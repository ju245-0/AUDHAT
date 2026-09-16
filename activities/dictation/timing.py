import time
from typing import Optional

import numpy as np

# 에너지 기반 발화 구간(VAD) 검출 파라미터. STT 엔진이 단어별 타임스탬프를 주지 않으므로
# response_delay_sec(6번)와 trial_duration_sec(5-2)의 발화 종료 시점을 근사하는 데 쓴다.
FRAME_MS = 20
NOISE_FLOOR_FRAMES_MS = 200
ONSET_ENERGY_MULTIPLIER = 3.0


class SessionTimer:
    """세션/문항 2단계 시간 측정(5-1, 5-2)을 담당한다."""

    def __init__(self):
        self._session_start = time.perf_counter()
        self._trial_start: Optional[float] = None

    def session_elapsed_sec(self) -> float:
        """5-1. 세션 시작부터 지금까지의 누적 경과 시간."""
        return time.perf_counter() - self._session_start

    def start_trial(self) -> None:
        self._trial_start = time.perf_counter()

    @property
    def trial_start(self) -> float:
        if self._trial_start is None:
            raise RuntimeError("start_trial()을 먼저 호출해야 합니다.")
        return self._trial_start

    def trial_elapsed_sec(self) -> float:
        """5-2. 문항 제시 시작부터 지금까지 걸린 시간."""
        if self._trial_start is None:
            raise RuntimeError("start_trial()을 먼저 호출해야 합니다.")
        return time.perf_counter() - self._trial_start


def detect_speech_bounds(
    audio: np.ndarray,
    sample_rate: int,
    frame_ms: int = FRAME_MS,
    noise_floor_ms: int = NOISE_FLOOR_FRAMES_MS,
    onset_multiplier: float = ONSET_ENERGY_MULTIPLIER,
) -> tuple[Optional[float], Optional[float]]:
    """녹음 버퍼에서 발화 시작/종료 시점(초, 버퍼 기준)을 에너지 기반으로 추정한다.

    STT의 단어별 타임스탬프가 없을 때 6번(반응 지연)과 5-2(문항 소요시간)를
    근사하기 위한 용도. 발화 구간을 찾지 못하면 (None, None)을 반환한다.
    """
    frame_len = max(1, int(sample_rate * frame_ms / 1000))
    if len(audio) < frame_len:
        return None, None

    samples = audio.astype(np.float64)
    n_frames = len(samples) // frame_len
    energies = np.array(
        [np.sqrt(np.mean(samples[i * frame_len : (i + 1) * frame_len] ** 2)) for i in range(n_frames)]
    )

    noise_frames = max(1, int(noise_floor_ms / frame_ms))
    noise_floor = float(np.mean(energies[: min(noise_frames, len(energies))]))
    threshold = max(noise_floor * onset_multiplier, 1e-6)

    above_threshold = energies > threshold
    if not above_threshold.any():
        return None, None

    onset_frame = int(np.argmax(above_threshold))
    offset_frame = len(above_threshold) - 1 - int(np.argmax(above_threshold[::-1]))

    onset_sec = onset_frame * frame_ms / 1000
    offset_sec = (offset_frame + 1) * frame_ms / 1000
    return onset_sec, offset_sec
