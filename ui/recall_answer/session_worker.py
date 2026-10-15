import random
import threading
from typing import Protocol

from PyQt5.QtCore import QThread, pyqtSignal

from activities.recall_answer.config import BLOCKS_PER_SESSION, QUESTIONS_PER_BLOCK
from activities.recall_answer.schema import QuestionBank
from ui.dictation_session_worker import BLOCK_ENCOURAGEMENT_TEMPLATES


class RecallAudioSequence(Protocol):
    def play_intro(self) -> None: ...

    def play_answer_word_notice(self) -> None: ...

    def play_answer_time_notice(self) -> None: ...

    def play_multi_answer_notice(self) -> None: ...

    def play_story(self, story) -> None: ...

    def wait_story_question_gap(self) -> None: ...

    def play_next_question(self) -> None: ...

    def play_question(self, question) -> float: ...

    def play_block_reward(self, reward_phrase: str) -> None: ...


class RecallAnswerSessionWorker(QThread):
    playback_started = pyqtSignal()
    answer_window_started = pyqtSignal(float)  # question audio-finished monotonic timestamp in ms
    answer_window_closed = pyqtSignal()
    block_completed = pyqtSignal()
    session_completed = pyqtSignal(list)
    trial_recorded = pyqtSignal(int, object)  # trial index, captured response
    trial_invalid = pyqtSignal(int, str, str)  # trial index, phase, message
    failed = pyqtSignal(str)

    def __init__(self, question_bank: QuestionBank, audio: RecallAudioSequence, parent=None):
        super().__init__(parent)
        self.question_bank = question_bank
        self.audio = audio
        self._response_event = threading.Event()
        self._stop_event = threading.Event()
        self._response_lock = threading.Lock()
        self._awaiting_response = False
        self._response = None

    def submit_response(self, response: object) -> bool:
        with self._response_lock:
            if not self._awaiting_response:
                return False
            self._response = response
            self._awaiting_response = False
            self._response_event.set()
            return True

    def stop(self) -> None:
        self._stop_event.set()
        self._response_event.set()

    def run(self) -> None:
        responses = []
        try:
            self.playback_started.emit()
            for play_notice in (self.audio.play_intro, self.audio.play_answer_word_notice,
                                self.audio.play_answer_time_notice, self.audio.play_multi_answer_notice):
                try:
                    play_notice()
                except Exception:  # noqa: BLE001 - 안내 음성이 실패해도 멈추지 않는다(글자는 시작 화면에 있다)
                    pass

            for block_index in range(BLOCKS_PER_SESSION):
                if self._stop_event.is_set():
                    return
                story = self.question_bank.stories[block_index]
                questions = sorted(
                    (question for question in self.question_bank.questions if question.story_id == story.story_id),
                    key=lambda question: question.order_in_block,
                )
                if len(questions) != QUESTIONS_PER_BLOCK:
                    raise ValueError(f"story {story.story_id} must have exactly two questions")
                base_index = block_index * QUESTIONS_PER_BLOCK

                try:
                    self.playback_started.emit()
                    self.audio.play_story(story)
                    self.audio.wait_story_question_gap()
                except Exception as exc:
                    # 오디오 오류: 이 블록의 문항을 모두 invalid로 남기고 블록을 건너뛴다.
                    for offset in range(len(questions)):
                        self.trial_invalid.emit(base_index + offset, "story", str(exc))
                    continue

                block_failed = False
                for offset, question in enumerate(questions):
                    trial_index = base_index + offset
                    if self._stop_event.is_set():
                        self.trial_invalid.emit(trial_index, "interrupted", "interrupted")
                        return
                    try:
                        if question.order_in_block == 2:
                            self.playback_started.emit()
                            self.audio.play_next_question()

                        self.playback_started.emit()
                        question_finished_s = self.audio.play_question(question)
                    except Exception as exc:
                        for rest in range(offset, len(questions)):
                            self.trial_invalid.emit(base_index + rest, "question", str(exc))
                        block_failed = True
                        break
                    question_finished_ms = question_finished_s * 1000
                    self._response_event.clear()
                    with self._response_lock:
                        self._response = None
                        self._awaiting_response = True
                    self.answer_window_started.emit(question_finished_ms)

                    while not self._response_event.wait(0.05):
                        if self._stop_event.is_set():
                            self.trial_invalid.emit(trial_index, "interrupted", "interrupted")
                            return

                    if self._stop_event.is_set():
                        self.trial_invalid.emit(trial_index, "interrupted", "interrupted")
                        return
                    with self._response_lock:
                        response = self._response
                    if response is None:
                        raise RuntimeError("response window closed without a captured response")
                    responses.append(response)
                    self.trial_recorded.emit(trial_index, response)
                    self.answer_window_closed.emit()

                if block_failed:
                    continue
                self.block_completed.emit()
                completed_questions = (block_index + 1) * QUESTIONS_PER_BLOCK
                reward_phrase = random.choice(BLOCK_ENCOURAGEMENT_TEMPLATES).format(count=completed_questions)
                self.audio.play_block_reward(reward_phrase)

            self.session_completed.emit(responses)
        except Exception as exc:
            with self._response_lock:
                self._awaiting_response = False
            self.failed.emit(str(exc))
