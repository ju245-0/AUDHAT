import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication, QLabel

from activities.recall_answer.input_capture import CapturedResponse
from activities.recall_answer.question_bank import load_question_bank
from ui.recall_answer.screens import RecallAnswerScreen
from ui.recall_answer.session_worker import RecallAnswerSessionWorker

_APP = QApplication.instance() or QApplication([])


class FakeClock:
    def __init__(self, seconds=0.0):
        self.seconds = seconds

    def __call__(self):
        return self.seconds


def test_playback_screen_contains_only_static_audio_icon():
    screen = RecallAnswerScreen()
    screen.show()
    screen.show_content_playback()
    QCoreApplication.processEvents()

    assert screen.stack.currentWidget() is screen.playback_page
    assert screen.playback_page.findChildren(QLabel) == []
    assert screen.audio_icon.isVisible()
    assert screen.answer_input.isEnabled() is False
    screen.close()


def test_answer_screen_shows_input_and_playbar_then_reuses_input():
    clock = FakeClock(10.0)
    screen = RecallAnswerScreen(clock=clock)
    screen.show()

    screen.begin_answer_window(10000)
    assert screen.stack.currentWidget() is screen.answer_page
    assert screen.answer_input.isEnabled()
    assert screen.playbar.isVisible()
    assert screen.playbar.isTextVisible() is False
    assert screen.playbar.value() == 1000
    clock.seconds = 15.0
    screen._update_playbar()
    assert screen.playbar.value() == 500

    clock.seconds = 10.0
    screen.answer_input.setText("답")
    screen.answer_input._submit_manually()
    QCoreApplication.processEvents()
    assert not screen.answer_input.isEnabled()

    clock.seconds = 11.0
    screen.begin_answer_window(11000)
    assert screen.answer_input.isEnabled()
    assert screen.answer_input.text() == ""

    screen.close()

@pytest.fixture(autouse=True)
def _all_five_bank_stories_as_blocks(monkeypatch):
    """이 파일의 시나리오는 문제은행 5개 이야기를 모두 쓴다(프로토타입 config 기본값은 2블록)."""
    monkeypatch.setattr("ui.recall_answer.session_worker.BLOCKS_PER_SESSION", 5)
    monkeypatch.setattr("ui.recall_answer.recall_answer_window.BLOCKS_PER_SESSION", 5)



class FakeAudioSequence:
    def __init__(self):
        self.calls = []
        self.reward_phrases = []
        self.question_index = 0

    def play_intro(self):
        self.calls.append("intro")

    def play_answer_word_notice(self):
        self.calls.append("answer_word_notice")

    def play_answer_time_notice(self):
        self.calls.append("answer_time_notice")

    def play_multi_answer_notice(self):
        self.calls.append("multi_answer_notice")

    def play_story(self, story):
        self.calls.append(("story", story.story_id))

    def wait_story_question_gap(self):
        self.calls.append("silent_gap")

    def play_next_question(self):
        self.calls.append("next_question")

    def play_question(self, question):
        self.calls.append(("question", question.question_id))
        self.question_index += 1
        return 20.0 + self.question_index

    def play_block_reward(self, reward_phrase=""):
        self.calls.append("block_reward")
        self.reward_phrases.append(reward_phrase)


def test_session_worker_runs_five_blocks_and_collects_ten_responses():
    bank = load_question_bank()
    audio = FakeAudioSequence()
    worker = RecallAnswerSessionWorker(bank, audio)
    t0_values = []
    completed = []
    failures = []

    def submit_at_window(t0_ms):
        t0_values.append(t0_ms)
        worker.submit_response(CapturedResponse("raw", t0_ms, None, t0_ms + 500, None, 500, None, True))

    worker.answer_window_started.connect(submit_at_window)
    worker.session_completed.connect(completed.append)
    worker.failed.connect(failures.append)
    worker.run()

    assert failures == []
    assert len(completed) == 1
    assert len(completed[0]) == 10
    assert t0_values == [21_000 + index * 1_000 for index in range(10)]
    assert audio.calls[:4] == ["intro", "answer_word_notice", "answer_time_notice", "multi_answer_notice"]
    assert audio.calls.count("block_reward") == 5
    assert all(phrase for phrase in audio.reward_phrases)  # 보상 문구는 음성으로 함께 전달
    assert audio.calls.count("next_question") == 5
    assert audio.calls.count("silent_gap") == 5
    assert sum(1 for call in audio.calls if isinstance(call, tuple) and call[0] == "story") == 5
    assert sum(1 for call in audio.calls if isinstance(call, tuple) and call[0] == "question") == 10


def test_session_worker_reports_missing_audio_provider_failure():
    class FailingAudio(FakeAudioSequence):
        def play_story(self, _story):
            raise FileNotFoundError("missing local story audio")

    worker = RecallAnswerSessionWorker(load_question_bank(), FailingAudio())
    failures = []
    invalid = []
    completed = []
    worker.failed.connect(failures.append)
    worker.trial_invalid.connect(lambda index, phase, message: invalid.append((index, phase, message)))
    worker.session_completed.connect(completed.append)

    worker.run()

    # 오디오 오류는 세션 실패가 아니라 해당 블록의 문항을 invalid로 남기고 다음 블록으로 넘어간다.
    assert failures == []
    assert invalid == [(i, "story", "missing local story audio") for i in range(10)]
    assert completed == [[]]


def test_session_worker_question_audio_error_invalidates_rest_of_block_only():
    class QuestionFails(FakeAudioSequence):
        def play_question(self, question):
            if question.question_id == "S01Q1":
                raise OSError("question audio broken")
            return super().play_question(question)

    worker = RecallAnswerSessionWorker(load_question_bank(), QuestionFails())
    invalid = []
    recorded = []
    worker.trial_invalid.connect(lambda index, phase, message: invalid.append((index, phase)))
    worker.trial_recorded.connect(lambda index, _response: recorded.append(index))
    worker.answer_window_started.connect(
        lambda t0: worker.submit_response(CapturedResponse("raw", t0, None, t0 + 5, None, 5, None, True))
    )

    worker.run()

    assert invalid == [(0, "question"), (1, "question")]
    assert recorded == list(range(2, 10))


def test_default_config_runs_two_blocks_and_four_questions(monkeypatch):
    monkeypatch.undo()  # 프로토타입 기본 config(2블록) 그대로
    audio = FakeAudioSequence()
    worker = RecallAnswerSessionWorker(load_question_bank(), audio)
    recorded = []
    worker.trial_recorded.connect(lambda index, _response: recorded.append(index))
    worker.answer_window_started.connect(
        lambda t0: worker.submit_response(CapturedResponse("raw", t0, None, t0 + 5, None, 5, None, True))
    )

    worker.run()

    assert recorded == [0, 1, 2, 3]
    assert audio.calls.count("block_reward") == 2
