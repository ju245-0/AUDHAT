import os
import tempfile
import time
import winsound
from typing import Optional

import numpy as np
import sounddevice as sd
from scipy.io.wavfile import write

from activities.dictation.error_classification import classify_trial_errors
from activities.dictation.schema import CounselorReview, Sentence, TrialRecord
from activities.dictation.scoring import compute_sentence_meaning_score
from activities.dictation.semantic import NullSemanticSimilarityJudge, SemanticSimilarityJudge
from activities.dictation.timing import SessionTimer, detect_speech_bounds
from speech.stt import SpeechToText
from speech.tts import TextToSpeech

SAMPLE_RATE = 16000
RECORD_SECONDS = 6
SIGNAL_BEEP_FREQUENCY_HZ = 1000
SIGNAL_BEEP_DURATION_MS = 300


def run_trial(
    sentence: Sentence,
    tts: TextToSpeech,
    stt: SpeechToText,
    session_timer: SessionTimer,
    session_id: str,
    user_id: str,
    trial_index: int,
    semantic_judge: Optional[SemanticSimilarityJudge] = None,
    record_seconds: int = RECORD_SECONDS,
) -> TrialRecord:
    """문항 1개를 처음부터 끝까지 수행한다: TTS 제시 -> 신호음 -> 녹음 -> STT -> 오류 분석.

    스펙 2(파이프라인), 5(3단계 시간 측정), 6(반응 속도 원자료), 8(저장 스키마)을 담당한다.
    """
    semantic_judge = semantic_judge or NullSemanticSimilarityJudge()

    session_elapsed_time_sec = session_timer.session_elapsed_sec()  # 5-1
    session_timer.start_trial()
    trial_start_ts = session_timer.trial_start

    tts.speak(sentence.text)

    winsound.Beep(SIGNAL_BEEP_FREQUENCY_HZ, SIGNAL_BEEP_DURATION_MS)
    signal_ts = time.perf_counter()

    recording = sd.rec(int(record_seconds * SAMPLE_RATE), samplerate=SAMPLE_RATE, channels=1, dtype="int16")
    sd.wait()
    record_end_ts = time.perf_counter()

    onset_sec, offset_sec = detect_speech_bounds(recording.flatten(), SAMPLE_RATE)
    response_delay_sec = onset_sec if onset_sec is not None else 0.0  # 6번: 원자료, 점수화에는 미사용
    speech_end_ts = signal_ts + (offset_sec if offset_sec is not None else (record_end_ts - signal_ts))
    trial_duration_sec = speech_end_ts - trial_start_ts  # 5-2

    tmp_path = _save_temp_wav(recording)
    try:
        stt_text = stt.transcribe_file(tmp_path)
    finally:
        os.remove(tmp_path)

    word_level_errors = classify_trial_errors(sentence, stt_text, semantic_judge)
    sentence_meaning_score = compute_sentence_meaning_score(len(sentence.words), word_level_errors)

    return TrialRecord(
        session_id=session_id,
        user_id=user_id,
        sentence_id=sentence.sentence_id,
        trial_index=trial_index,
        session_elapsed_time_sec=session_elapsed_time_sec,
        trial_duration_sec=trial_duration_sec,
        response_delay_sec=response_delay_sec,
        original_text=sentence.text,
        stt_text=stt_text,
        word_level_errors=word_level_errors,
        sentence_meaning_score=sentence_meaning_score,
        counselor_review=CounselorReview(),
    )


def _save_temp_wav(recording: np.ndarray) -> str:
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        write(tmp.name, SAMPLE_RATE, recording)
        return tmp.name
