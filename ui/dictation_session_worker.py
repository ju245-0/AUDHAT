import random
import threading
from typing import Optional

from PyQt5.QtCore import QThread, pyqtSignal

from activities.dictation.config import BATCH_SIZE, compute_block_index, compute_total_blocks, is_block_boundary
from activities.dictation.pipeline import run_trial
from activities.dictation.repository import save_session_summary, save_trial
from activities.dictation.schema import Sentence, TrialRecord
from activities.dictation.semantic import SemanticSimilarityJudge
from activities.dictation.session_ordering import build_balanced_session_order
from activities.dictation.timing import SessionTimer
from report.dictation_report import build_session_summary
from speech.fallback_tts import speak_guide
from speech.streaming_stt import StreamingSpeechToText
from speech.tts import TextToSpeech

INTRO_ANNOUNCEMENT_TEXT = (
    "지금부터 받아 말하기 활동을 시작합니다. 문장을 한 번 들려드립니다. "
    "문장이 끝나면 들은 내용을 최대한 정확하게 말해주세요."
)

# 매번 완전히 같은 문장이면 지루하니 2~3개 중 무작위로 고른다 (정오 여부와 무관한 문구로 고정).
BLOCK_ENCOURAGEMENT_TEMPLATES = [
    "{count}문제를 완료했습니다. 잘하고 있습니다.",
    "{count}문제를 마쳤습니다. 계속해봐요.",
    "지금까지 {count}문제를 완료했습니다. 훌륭합니다.",
]


class DictationSessionWorker(QThread):
    """받아 말하기 세션 전체(안내 -> 문항 반복 -> 블록 체크포인트 -> 종료)를
    백그라운드 스레드에서 진행하고, 화면 전환이 필요한 시점마다 시그널을 emit한다.

    TTS/STT/VAD 호출은 모두 블로킹이라 UI 스레드에서 직접 실행하면 화면이 멈춘다.
    """

    listening_started = pyqtSignal()
    speaking_started = pyqtSignal()
    trial_completed = pyqtSignal(object)  # TrialRecord
    block_checkpoint = pyqtSignal(int, int)  # (completed_block_index, total_blocks)
    session_completed = pyqtSignal(list)  # list[TrialRecord]

    def __init__(
        self,
        sentences: list[Sentence],
        tts: TextToSpeech,
        stt: StreamingSpeechToText,
        session_id: str,
        user_id: str,
        batch_size: int = BATCH_SIZE,
        semantic_judge: Optional[SemanticSimilarityJudge] = None,
        parent=None,
    ):
        super().__init__(parent)
        self.sentences = sentences
        self.tts = tts
        self.stt = stt
        self.session_id = session_id
        self.user_id = user_id
        self.batch_size = batch_size
        self.semantic_judge = semantic_judge

        self._continue_event = threading.Event()
        self._stop_event = threading.Event()

    def continue_after_checkpoint(self) -> None:
        """체크포인트 화면의 '계속하기' 버튼이 호출한다."""
        self._continue_event.set()

    def stop(self) -> None:
        """프로그램(통합 흐름)이 부르는 중단. 대기 중인 체크포인트와 듣기를 깨우고 다음 경계에서 끝낸다.
        여러 번 불러도 안전하다. 중단된 trial은 저장하지 않는다."""
        self._stop_event.set()
        self._continue_event.set()

    @property
    def stop_requested(self) -> bool:
        return self._stop_event.is_set()

    def run(self) -> None:
        ordered_sentences = build_balanced_session_order(self.sentences)
        total_trials = len(ordered_sentences)
        total_blocks = compute_total_blocks(total_trials, self.batch_size)
        session_timer = SessionTimer()
        trials: list[TrialRecord] = []

        if self._stop_event.is_set():
            return
        self.listening_started.emit()
        speak_guide(self.tts, INTRO_ANNOUNCEMENT_TEXT)  # 안내 음성이 실패해도 멈추지 않는다(글자는 시작 화면에 있다)

        for trial_index, sentence in enumerate(ordered_sentences, start=1):
            if self._stop_event.is_set():
                return
            block_index = compute_block_index(trial_index, self.batch_size)

            trial = run_trial(
                sentence=sentence,
                tts=self.tts,
                stt=self.stt,
                session_timer=session_timer,
                session_id=self.session_id,
                user_id=self.user_id,
                trial_index=trial_index,
                block_index=block_index,
                semantic_judge=self.semantic_judge,
                on_listening_start=self.listening_started.emit,
                on_speaking_start=self.speaking_started.emit,
                abort_event=self._stop_event,
            )
            if self._stop_event.is_set():
                return  # 중단된 trial은 저장하지 않는다
            save_trial(trial)
            trials.append(trial)
            self.trial_completed.emit(trial)

            is_last_trial = trial_index == total_trials
            if is_last_trial:
                save_session_summary(build_session_summary(self.session_id, self.user_id, trials))
                self.session_completed.emit(trials)
                return

            if is_block_boundary(trial_index, self.batch_size):
                completed_block = trial_index // self.batch_size
                phrase = random.choice(BLOCK_ENCOURAGEMENT_TEMPLATES).format(count=trial_index)
                self._continue_event.clear()
                self.block_checkpoint.emit(completed_block, total_blocks)
                self.tts.speak(phrase)
                self._continue_event.wait()
                if self._stop_event.is_set():
                    return
