import time
from collections.abc import Callable

from activities.recall_answer.clock import monotonic_seconds
from activities.recall_answer.audio import play_content_start_signal
from activities.recall_answer.config import (
    GAP_STORY_TO_QUESTION_MS,
    QUESTION_START_SIGNAL_HZ,
    STORY_START_SIGNAL_HZ,
)
from speech.tts import TextToSpeech


class RecallTTSAudioSequence:
    """Recall activity playback using the application's injected blocking TTS."""

    def __init__(
        self,
        tts: TextToSpeech,
        *,
        clock: Callable[[], float] = monotonic_seconds,
        signal_player: Callable[[int, int], object] | None = None,
        wait: Callable[[float], None] = time.sleep,
    ):
        self.tts = tts
        self._clock = clock
        self._signal_player = signal_player
        self._wait = wait

    def play_intro(self) -> None:
        self.tts.speak("이야기를 듣고 이후 질문에 답하세요.")

    def play_answer_word_notice(self) -> None:
        self.tts.speak("답은 단어로만 입력하세요.")

    def play_answer_time_notice(self) -> None:
        self.tts.speak("질문이 끝나면 10초 안에 답을 입력하세요.")

    def play_multi_answer_notice(self) -> None:
        self.tts.speak("답이 여러 개이면 쉼표로 구분해 입력하세요.")

    def play_story(self, story) -> None:
        self._play_start_signal(STORY_START_SIGNAL_HZ)
        self.tts.speak(story.text)

    def wait_story_question_gap(self) -> None:
        self._wait(GAP_STORY_TO_QUESTION_MS / 1000)

    def play_next_question(self) -> None:
        self.tts.speak("다음 질문입니다.")

    def play_question(self, question) -> float:
        self._play_start_signal(QUESTION_START_SIGNAL_HZ)
        self.tts.speak(question.question_text)
        return self._clock()

    def play_block_reward(self, reward_phrase: str = "") -> None:
        # 블록 완료는 화면 표시 없이 음성으로만 전달한다(보상 문구 포함).
        self.tts.speak(f"한 블록을 마쳤어요. {reward_phrase}".strip())

    def _play_start_signal(self, frequency_hz: int) -> None:
        play_content_start_signal(
            frequency_hz,
            signal_player=self._signal_player,
        )
