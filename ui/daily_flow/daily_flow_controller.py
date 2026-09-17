import uuid
from datetime import date, datetime

from PyQt5.QtWidgets import QStackedWidget, QVBoxLayout, QWidget

from core.daily.activity_registry import AVAILABLE_ACTIVITIES, available_activity_ids, get_activity_descriptor
from core.daily.daily_repository import append_mood_check, save_daily_summary, save_participation_rating, save_today_plan
from core.daily.daily_schema import DailySummary, MoodCheck, ParticipationRating, PlannedActivity, TodayPlan
from core.daily.personalization import SimplePersonalizationStub
from ui.daily_flow.screen_home import HomeScreen
from ui.daily_flow.screen_login import LoginScreen
from ui.daily_flow.screen_mood_check import MoodCheckScreen
from ui.daily_flow.screen_my_records import MyRecordsScreen
from ui.daily_flow.screen_participation_rating import ParticipationRatingScreen
from ui.daily_flow.screen_result_reveal import ResultRevealScreen
from ui.daily_flow.screen_today_plan import TodayPlanScreen
from ui.daily_flow.screen_transition import TransitionScreen
from ui.design_tokens import app_stylesheet, load_app_font_family


def _new_session_id() -> str:
    return f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"


class DailyFlowController(QWidget):
    """로그인 ~ 활동 반복 ~ 자기평가 ~ 결과 ~ 대시보드까지 하루 전체 흐름을 관장하는
    최상위 컨트롤러 (스펙 2절). 개별 활동 화면(DictationUserWindow 등)은 이 컨트롤러가
    QStackedWidget에 페이지로 끼워 넣는 방식으로 통합하고, 그 내부 상태 전이 로직은
    건드리지 않는다.
    """

    def __init__(self, tts, stt, parent=None):
        super().__init__(parent)
        self.tts = tts
        self.stt = stt
        self.personalization = SimplePersonalizationStub()

        self.user_id: str | None = None
        self.daily_session_id: str | None = None
        self.planned_activities: list[PlannedActivity] = []
        self.current_activity_index = 0
        self.today_trials: list = []
        self._current_activity_instance_id: str | None = None
        self._current_activity_descriptor = None
        self._activity_window: QWidget | None = None

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle("AUDHAT")
        self.resize(480, 760)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)

        self.login_screen = LoginScreen()
        self.today_plan_screen = TodayPlanScreen()
        self.mood_check_screen = MoodCheckScreen()
        self.transition_screen = TransitionScreen()
        self.participation_screen = ParticipationRatingScreen()
        self.result_screen = ResultRevealScreen()
        self.home_screen = HomeScreen()
        self.records_screen = MyRecordsScreen()

        for screen in (
            self.login_screen,
            self.today_plan_screen,
            self.mood_check_screen,
            self.transition_screen,
            self.participation_screen,
            self.result_screen,
            self.home_screen,
            self.records_screen,
        ):
            self.stack.addWidget(screen)

        self.login_screen.login_succeeded.connect(self._on_login_succeeded)
        self.today_plan_screen.start_clicked.connect(self._on_plan_confirmed)
        self.today_plan_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.mood_check_screen.next_clicked.connect(self._on_mood_submitted)
        self.transition_screen.next_clicked.connect(self._on_transition_next)
        self.participation_screen.submitted.connect(self._on_participation_submitted)
        self.result_screen.confirmed.connect(self._on_result_confirmed)
        self.home_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.records_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)

        self.stack.setCurrentWidget(self.login_screen)

    # --- 로그인 ---
    def _on_login_succeeded(self, user_id: str) -> None:
        self.user_id = user_id
        self.home_screen.set_user(user_id)
        self.records_screen.set_user(user_id)
        self._go_to_today_plan()

    # --- 오늘의 활동 ---
    def _go_to_today_plan(self) -> None:
        plan_items = self.personalization.plan_today(self.user_id, available_activity_ids())
        display_names = {d.activity_id: d.display_name for d in AVAILABLE_ACTIVITIES}
        self.today_plan_screen.set_plan(plan_items, display_names)
        self.stack.setCurrentWidget(self.today_plan_screen)

    def _on_plan_confirmed(self, planned_activities: list[PlannedActivity]) -> None:
        self.planned_activities = planned_activities
        self.current_activity_index = 0
        self.today_trials = []
        self.daily_session_id = _new_session_id()

        save_today_plan(TodayPlan(session_id=self.daily_session_id, user_id=self.user_id, planned_activities=planned_activities))
        self._start_current_activity()

    # --- 활동 실행 ---
    def _start_current_activity(self) -> None:
        planned = self.planned_activities[self.current_activity_index]
        descriptor = get_activity_descriptor(planned.activity_id)
        self._current_activity_descriptor = descriptor
        self._current_activity_instance_id = _new_session_id()

        window = descriptor.create_window(
            self.user_id,
            self._current_activity_instance_id,
            planned.user_adjusted_blocks,
            self.tts,
            self.stt,
            on_session_completed=self._on_activity_session_completed,
        )

        if self._activity_window is not None:
            self.stack.removeWidget(self._activity_window)
            self._activity_window.deleteLater()
        self._activity_window = window
        self.stack.addWidget(window)
        self.stack.setCurrentWidget(window)

    def _on_activity_session_completed(self, trials: list) -> None:
        # 스펙 0-1: (구) COMPLETE 화면을 건너뛰고 음성 안내 -> 기분 체크로 바로 연결한다.
        self.today_trials.extend(trials)
        descriptor = self._current_activity_descriptor
        # 활동명에 따라 조사(을/를)가 달라지는 문제를 피하기 위해 "활동을"로 고정한다.
        self.tts.speak(f"{descriptor.display_name} 활동을 마쳤습니다. 수고하셨습니다.")
        self.mood_check_screen.set_activity_name(descriptor.display_name)
        self.stack.setCurrentWidget(self.mood_check_screen)

    # --- 기분 체크 ---
    def _on_mood_submitted(self, mood_rating: str) -> None:
        mood_check = MoodCheck(
            session_id=self.daily_session_id,
            activity_id=self._current_activity_descriptor.activity_id,
            activity_instance_id=self._current_activity_instance_id,
            mood_rating=mood_rating,
            timestamp=datetime.now().isoformat(),
        )
        append_mood_check(mood_check, self.user_id)

        self.current_activity_index += 1
        if self.current_activity_index < len(self.planned_activities):
            self._start_current_activity()
        else:
            self.stack.setCurrentWidget(self.transition_screen)

    # --- 전환 안내 ---
    def _on_transition_next(self) -> None:
        self.participation_screen.reset()
        self.stack.setCurrentWidget(self.participation_screen)

    # --- 참여 평가 ---
    def _on_participation_submitted(self, rating: int, tags: list[str], comment: str) -> None:
        record = ParticipationRating(
            session_id=self.daily_session_id,
            user_id=self.user_id,
            participation_rating=rating,
            attitude_tags=tags,
            comment=comment or None,
            timestamp=datetime.now().isoformat(),
        )
        save_participation_rating(record)

        overall_score_percent = (
            sum(t.sentence_meaning_score for t in self.today_trials) / len(self.today_trials) * 100
            if self.today_trials
            else 0.0
        )
        daily_summary = DailySummary(
            session_id=self.daily_session_id,
            user_id=self.user_id,
            date=date.today().isoformat(),
            completed_activity_count=len(self.planned_activities),
            overall_score_percent=overall_score_percent,
            timestamp=datetime.now().isoformat(),
        )
        save_daily_summary(daily_summary)

        self.result_screen.set_result(len(self.planned_activities), overall_score_percent)
        self.stack.setCurrentWidget(self.result_screen)

    # --- 결과 공개 ---
    def _on_result_confirmed(self) -> None:
        self.home_screen.refresh()
        self.records_screen.refresh()
        self.stack.setCurrentWidget(self.home_screen)

    # --- 하단 내비게이션 ---
    def _on_bottom_nav(self, tab_id: str) -> None:
        if tab_id == "home":
            self.home_screen.refresh()
            self.stack.setCurrentWidget(self.home_screen)
        elif tab_id == "records":
            self.records_screen.refresh()
            self.stack.setCurrentWidget(self.records_screen)
        elif tab_id == "today":
            self._go_to_today_plan()
