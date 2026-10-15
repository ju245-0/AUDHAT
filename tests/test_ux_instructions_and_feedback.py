"""화면 UX: 활동 지시문 글자 표시, 키보드 입력 피드백 제거, 블록 보상은 음성으로만, 오늘의 총평."""
from PyQt5.QtWidgets import QApplication, QLabel

from activities.voice_reaction.config import GUIDE_TEXT
from ui.daily_flow.screen_participation_rating import ParticipationRatingScreen
from ui.dictation_screens import BlockCheckpointScreen, StartScreen
from ui.dictation_session_worker import INTRO_ANNOUNCEMENT_TEXT
from ui.recall_answer.screens import RecallAnswerScreen
from ui.voice_reaction.entry_screen import EntryScreen
from ui.voice_reaction.problem_screen import ProblemScreen

_APP = QApplication.instance() or QApplication([])


def _texts(widget):
    return [w.text() for w in widget.findChildren(QLabel)]


def test_spoken_instructions_are_also_shown_on_the_start_screens():
    assert INTRO_ANNOUNCEMENT_TEXT in _texts(StartScreen())  # 받아 말하기
    assert GUIDE_TEXT in _texts(EntryScreen())  # 목소리 반응하기
    recall = " ".join(_texts(RecallAnswerScreen()))
    for sentence in ("이야기를 듣고 이후 질문에 답하세요.", "답은 단어로만 입력하세요.", "10초 안에 답을 입력하세요.", "쉼표로 구분해 입력하세요."):
        assert sentence in recall  # 기억하고 답변하기


def test_voice_reaction_has_no_key_feedback_dot():
    screen = ProblemScreen()
    assert not hasattr(screen, "confirm_dot")  # 키 입력 확인 점(동그라미) 삭제


def test_block_reward_is_voice_only_on_the_checkpoint_screen():
    screen = BlockCheckpointScreen()
    screen.set_progress(1, 3)
    shown = [w.text() for w in screen.findChildren(QLabel) if w.isVisibleTo(screen) and w.text()]
    assert shown == []  # "1 / 3", "블록을 마쳤어요" 같은 글자는 화면에 없다(음성으로만)
    assert screen.continue_button.text() == "계속하기"


def test_end_of_day_screen_is_the_daily_summary_with_a_free_text_box():
    screen = ParticipationRatingScreen()
    assert "오늘의 총평" in _texts(screen) and "총평" in screen.comment_input.placeholderText()
