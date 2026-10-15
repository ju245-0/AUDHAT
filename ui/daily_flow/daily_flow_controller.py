import uuid
from datetime import date, datetime
from typing import Callable, Optional

from pathlib import Path

from PyQt5.QtCore import Qt, QTimer
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from core.daily.daily_repository import append_mood_check, save_daily_summary, save_participation_rating, save_today_plan
from core.daily.daily_schema import DailySummary, MoodCheck, ParticipationRating, PlannedActivity, TodayPlan
from core.integration import config as integration_config
from core.integration.bootstrap import build_registry, default_services
from core.integration.plans import make_plan
from core.integration.planner import Planner
from core.integration.preference import PreferenceStore
from core.integration.registry import ActivityRegistry
from core.integration.result_gate import ResultGate
from core.integration.services import ServiceContainer
from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring.user_view import activity_card
from core.integration import test_mode as test_mode_module
from ui.daily_flow.gated_stack import GatedStack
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
    """로그인 ~ 활동 반복 ~ 자기평가 ~ 결과 ~ 대시보드까지 하루 전체 흐름을 관장하는 최상위 컨트롤러.

    활동은 레지스트리(ActivityRegistry)로만 접근한다(활동 이름 하드코딩 없음). 활동 위젯은 QStackedWidget의
    페이지로 끼워 넣고, 활동이 끝나면 이전 runner.stop() 완료를 확인한 뒤 음성 -> 기분 체크 -> 다음 활동으로 간다.
    활동 중간에는 점수·정답 화면이 어디에도 뜨지 않으며 결과는 참여 평가 제출 뒤에만 공개된다.
    """

    def __init__(
        self,
        tts,
        stt,
        parent=None,
        *,
        registry: Optional[ActivityRegistry] = None,
        services: Optional[ServiceContainer] = None,
        integration_store: Optional[IntegrationStore] = None,
        today: Callable[[], date] = date.today,
        test_mode: bool = False,
        test_root: Optional[Path] = None,
        registry_builder: Optional[Callable] = None,
    ):
        """test_mode=True(--test-mode 또는 AUDHAT_TEST_MODE): 모든 기록을 data/test_mode/ 아래 별도 위치에 저장하고, 결과 게이트와
        참여 평가 대기를 건너뛰며, 활동 중 컨트롤 패널과 상단 "테스트 모드" 띠를 보여 준다. 일반 모드 저장소는 건드리지 않는다."""
        super().__init__(parent)
        self.tts = tts
        self.stt = stt
        self.test_mode = test_mode
        self.test_root = Path(test_root) if test_root else test_mode_module.default_test_root()
        self.services = services or default_services(tts, stt)
        if test_mode:
            self.integration_store = integration_store or test_mode_module.test_store(self.test_root)
            self.daily_dir = test_mode_module.daily_dir(self.test_root)
            builder = registry_builder or (lambda store: test_mode_module.build_test_registry(store, self.test_root))
            self.registry = registry or builder(self.integration_store)
        else:
            self.integration_store = integration_store or IntegrationStore()
            self.daily_dir = None
            self.registry = registry or build_registry(store=self.integration_store)
        self._daily_kw = {"base_dir": self.daily_dir} if test_mode else {}
        self._test_leaving = False
        self.counselor_windows: list = []
        self.planner = Planner(self.integration_store)
        self.preferences = PreferenceStore(self.integration_store)
        self.result_gate = ResultGate(self.integration_store)
        self._today = today

        self.user_id: str | None = None
        self.daily_session_id: str | None = None
        self.planned_activities: list[PlannedActivity] = []
        self.current_activity_index = 0
        self.results: list = []  # ActivitySessionResult (활동별)
        self.errors: list[str] = []  # 정리 실패·aborted 등 기록
        self._today_plan = None
        self._current_activity_instance_id: str | None = None
        self._current_manifest = None
        self._runner = None
        self._activity_window: QWidget | None = None
        self._result_panels: dict[str, QWidget | None] = {}  # 활동 id -> 활동 자체 결과 화면(result_panel)

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle("AUDHAT")
        self.resize(480, 760)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        self.test_banner = QLabel(test_mode_module.BANNER_TEXT)  # 모든 화면 상단 띠(테스트 모드에서만 보임)
        self.test_banner.setAlignment(Qt.AlignCenter)
        self.test_banner.setStyleSheet("background: #B45A3C; color: white; font-weight: bold; padding: 4px;")
        self.test_banner.setVisible(test_mode)
        layout.addWidget(self.test_banner)
        self.stack = GatedStack()
        layout.addWidget(self.stack, stretch=1)
        self.test_panel = self._build_test_panel()
        layout.addWidget(self.test_panel)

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

        # 결과 게이트: 참여 평가가 저장되기 전에는 결과·홈·내 기록으로 어떤 경로로도 전환/표시되지 않는다
        # (홈·내 기록은 과거 날짜 기록이 있으므로 막지 않고, 대기 중인 날짜의 자료만 화면이 가린다)
        self.stack.protect(self.result_screen)
        self.stack.is_locked = self.results_locked
        self.stack.on_blocked = lambda name: self.errors.append(f"blocked: {name} before the participation rating was saved")
        self.result_screen.gate_check = self.results_locked
        self.home_screen.hidden_date = self.records_hidden_date
        self.records_screen.hidden_date = self.records_hidden_date
        self.home_screen.notice_check = self.unrated_notice

        self.login_screen.login_succeeded.connect(self._on_login_succeeded)
        self.today_plan_screen.preference_start_clicked.connect(self._on_preference_confirmed)
        self.today_plan_screen.test_activities_chosen.connect(self._on_test_activities_chosen)
        self.today_plan_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.mood_check_screen.next_clicked.connect(self._on_mood_submitted)
        self.transition_screen.next_clicked.connect(self._on_transition_next)
        self.participation_screen.submitted.connect(self._on_participation_submitted)
        self.result_screen.confirmed.connect(self._on_result_confirmed)
        self.home_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.records_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)

        self.stack.setCurrentWidget(self.login_screen)
        self.stack.currentChanged.connect(lambda _index: self._update_test_panel())

    # --- 테스트 모드 컨트롤 패널 ---
    def _build_test_panel(self) -> QWidget:
        panel = QWidget()
        panel.setStyleSheet("background: #F6E7E0;")
        row = QHBoxLayout(panel)
        row.setContentsMargins(8, 6, 8, 6)
        self.test_buttons: dict[str, QPushButton] = {}
        for action, text in (("next", "여기까지 저장하고 다음 활동"), ("results", "결과 확인 창으로"),
                             ("counselor", "상담가 화면으로"), ("home", "홈으로")):
            button = QPushButton(text)
            button.setFocusPolicy(Qt.NoFocus)  # 활동의 키 입력을 가로채지 않는다
            button.clicked.connect(lambda _checked=False, a=action: self._test_leave(a))
            row.addWidget(button)
            self.test_buttons[action] = button
        panel.setVisible(False)
        return panel

    def _update_test_panel(self) -> None:
        # 활동이 실행 중인 화면에서만 보인다
        self.test_panel.setVisible(self.test_mode and self._activity_window is not None
                                   and self.stack.currentWidget() is self._activity_window)

    def _test_leave(self, action: str) -> None:
        """활동을 stop()으로 중단하고, 끝난 시행까지만 집계한 결과(aborted)가 저장된 뒤 이동한다. 두 번 눌러도 한 번만 처리한다."""
        if (not self.test_mode or self._test_leaving or self._runner is None or self._activity_window is None
                or self.stack.currentWidget() is not self._activity_window):
            return
        self._test_leaving = True
        runner = self._runner
        for signal, slot in ((runner.finished, self._on_activity_finished), (runner.aborted, self._on_activity_aborted)):
            try:
                signal.disconnect(slot)  # 일반 흐름(기분 체크 등)으로 새지 않게 한다
            except TypeError:
                pass
        self._stop_runner_then(lambda: self._test_after_stop(action, runner))

    def _test_after_stop(self, action: str, runner) -> None:
        result = getattr(runner, "result", None)
        if result is not None and all(r.session_id != result.session_id for r in self.results):
            self.results.append(result)
        if action == "next":
            self.current_activity_index += 1
            if self.current_activity_index < len(self.planned_activities):
                self._start_current_activity()
            else:
                self._show_test_results()
        elif action == "results":
            self._show_test_results()
        elif action == "counselor":
            self._show_test_results()
            self.open_counselor_window()
        elif action == "home":
            self.home_screen.refresh()
            self.stack.setCurrentWidget(self.home_screen)

    def _test_result_items(self) -> list:
        names = self._display_names()
        items = []
        for r in self.results:
            if r.status == "completed" and not getattr(r, "partial", False):
                text = f"{r.allocation_score:.0f}%" if r.allocation_score is not None else "완료"
            else:
                text = f"{test_mode_module.RECORD_LABEL} 끝난 시행 {r.completed_trials if r.completed_trials is not None else 0}개"
            items.append((names.get(r.activity_id, r.activity_id), text, self._result_panels.get(r.activity_id)))
        return items

    def _show_test_results(self) -> None:
        self.result_screen.set_activities(self._test_result_items())
        self.stack.setCurrentWidget(self.result_screen)

    def open_counselor_window(self):
        """테스트 기록을 볼 수 있는 상담가 화면(테스트 저장소, 테스트 모드 띠, "(테스트·부분)" 라벨)."""
        from core.integration.bootstrap import build_report_service
        from ui.counselor.main_window import CounselorMainWindow

        service = build_report_service(self.registry, self.integration_store, include_test=True)
        window = CounselorMainWindow(self.user_id, None, service=service, test_mode=True, daily_dir=self.daily_dir,
                                     today=self._today().isoformat())
        window.show()
        self.counselor_windows.append(window)
        return window

    # --- 로그인 ---
    def results_locked(self) -> bool:
        """참여 평가가 저장되기 전(하루 세션이 진행 중이거나 평가를 안 마친 채 끝난 경우)이면 True."""
        if self.test_mode:
            return False  # 테스트 모드는 결과 게이트와 참여 평가 대기를 건너뛴다
        return self.user_id is not None and self.result_gate.is_locked(self.user_id)

    def records_hidden_date(self) -> str | None:
        """참여 평가를 기다리는 세션의 날짜(그 날짜의 점수·추이만 가린다)."""
        if self.test_mode:
            return None
        return self.result_gate.pending_date(self.user_id) if self.user_id else None

    def unrated_notice(self) -> bool:
        """홈에 미평가 세션 안내를 보여 줄지: 평가를 기다리는 세션이 있고 지금 진행 중인 세션이 아닐 때."""
        if not self.user_id or self.test_mode:
            return False
        pending = self.result_gate.pending_session(self.user_id)
        if pending is None:
            return False
        return self.result_gate.phase(self.user_id) == "awaiting_rating" or pending != self.daily_session_id

    def _on_login_succeeded(self, user_id: str) -> None:
        self.user_id = user_id
        self.result_gate.bind(user_id)
        self.home_screen.set_user(user_id)
        self.records_screen.set_user(user_id)
        self._go_to_today_plan()

    # --- 오늘의 활동 ---
    def _display_names(self) -> dict[str, str]:
        return {m.activity_id: m.display_name for m in self.registry.list(include_disabled=True)}

    def _go_to_today_plan(self) -> None:
        enabled_ids = [m.activity_id for m in self.registry.list()]
        self._today_plan = self.planner.plan_today(self.user_id, self._today().isoformat(), enabled_ids)
        selectable = self.preferences.options(self.user_id, self._today_plan.activities)
        self.today_plan_screen.set_preference_plan(self._today_plan.activities, self._display_names(), selectable)
        if self.test_mode:  # 테스트 모드: 오늘의 계획과 별개로 원하는 활동을 골라 실행할 수 있다
            names = self._display_names()
            self.today_plan_screen.set_test_picker([(m.activity_id, names[m.activity_id]) for m in self.registry.list()])
        self.stack.setCurrentWidget(self.today_plan_screen)

    def _on_preference_confirmed(self, preferred_activity_id: str) -> None:
        today = self._today().isoformat()
        # 선택과 그날의 선택지를 기록한다(참고 자료). 분량 가산은 PREFERENCE_ADJUSTS_VOLUME=False라 하지 않는다.
        self.preferences.record(self.user_id, today, self._today_plan.activities, preferred_activity_id)
        self.planned_activities = []
        for activity_id in self._today_plan.activities:
            blocks = self.registry.get(activity_id).manifest.block_spec.blocks_range[0]
            self.planned_activities.append(PlannedActivity(activity_id=activity_id, system_blocks=blocks, user_adjusted_blocks=blocks))
        self.current_activity_index = 0
        self.results = []
        self.daily_session_id = _new_session_id()
        self._result_panels = {}
        self._test_leaving = False
        if not self.test_mode:  # 테스트 모드는 일반 모드의 대기 상태 파일을 만들거나 바꾸지 않는다
            self.result_gate.begin(self.user_id, self.daily_session_id, self._today().isoformat())  # 평가 저장 전까지 결과 화면을 잠근다
        save_today_plan(TodayPlan(session_id=self.daily_session_id, user_id=self.user_id, planned_activities=self.planned_activities),
                        **self._daily_kw)
        self._start_current_activity()

    def _on_test_activities_chosen(self, activity_ids: list) -> None:
        """테스트 모드: 고른 활동을 고른 순서대로 실행한다(선호 선택·planner 기록은 만들지 않는다)."""
        if not self.test_mode or not activity_ids:
            return
        self.planned_activities = []
        for activity_id in activity_ids:
            blocks = self.registry.get(activity_id).manifest.block_spec.blocks_range[0]
            self.planned_activities.append(PlannedActivity(activity_id=activity_id, system_blocks=blocks, user_adjusted_blocks=blocks))
        self.current_activity_index = 0
        self.results = []
        self.daily_session_id = _new_session_id()
        self._result_panels = {}
        self._test_leaving = False
        save_today_plan(TodayPlan(session_id=self.daily_session_id, user_id=self.user_id, planned_activities=self.planned_activities),
                        **self._daily_kw)
        self._start_current_activity()

    # --- 활동 실행 ---
    def _start_current_activity(self) -> None:
        planned = self.planned_activities[self.current_activity_index]
        self._current_manifest = self.registry.get(planned.activity_id).manifest
        plan = make_plan(planned.activity_id, self.daily_session_id, self.user_id, self._today_plan.day_index)
        if self.test_mode:
            plan.settings_snapshot["test_mode"] = True  # 어댑터가 저장하는 result.json의 settings_snapshot에 들어간다
        try:
            runner = self.registry.create(plan, self.services)
        except Exception as error:  # noqa: BLE001 - 필요한 서비스(예: STT)가 없는 활동은 건너뛰고 다음으로 간다
            self.errors.append(f"{planned.activity_id} could not start: {error}")
            self._advance_after_activity()
            return
        if self.test_mode and hasattr(runner, "store"):
            runner.store = self.integration_store  # 어떤 레지스트리로 만들었든 결과 사본은 테스트 저장소로 간다
        self._test_leaving = False
        self._runner = runner
        self._current_activity_instance_id = getattr(runner, "session_id", None) or _new_session_id()

        window = runner.widget()
        if self._activity_window is not None:
            self.stack.removeWidget(self._activity_window)
            self._activity_window.deleteLater()
        self._activity_window = window
        self.stack.addWidget(window)
        self.stack.setCurrentWidget(window)
        runner.finished.connect(self._on_activity_finished)
        runner.aborted.connect(self._on_activity_aborted)
        runner.start()
        self._give_focus(window)

    @staticmethod
    def _give_focus(widget: QWidget) -> None:
        widget.setFocus()
        window = widget.window()
        if window is not None:
            window.activateWindow()

    def _on_activity_finished(self, result) -> None:
        self.results.append(result)
        panel = self._runner.result_panel() if self._runner is not None else None
        if panel is not None:
            self._result_panels[result.activity_id] = panel  # 결과 공개 단계에서만 보여 준다
        self._stop_runner_then(self._after_activity_finished)

    def _on_activity_aborted(self, reason: str) -> None:
        # 그때까지의 기록은 어댑터가 status=partial로 저장했다. 오류여도 멈추지 않고 다음 단계로 간다.
        self.errors.append(f"{self._current_manifest.activity_id} aborted: {reason}")
        runner_result = getattr(self._runner, "result", None)
        if runner_result is not None:
            self.results.append(runner_result)
        self._stop_runner_then(self._advance_after_activity)

    def _stop_runner_then(self, proceed: Callable[[], None]) -> None:
        """이전 runner.stop()이 끝난 것을 확인한 뒤에만 다음으로 간다(최대 STOP_WAIT_SECONDS, 초과 시 오류 기록 후 진행)."""
        runner = self._runner
        state = {"done": False}

        def go() -> None:
            if state["done"]:
                return
            state["done"] = True
            proceed()

        if runner is None or runner.is_stopped:
            go()
            return
        runner.stopped.connect(go)
        QTimer.singleShot(int(integration_config.STOP_WAIT_SECONDS * 1000), lambda: self._stop_timeout(state, go))
        runner.stop()

    def _stop_timeout(self, state: dict, go: Callable[[], None]) -> None:
        if not state["done"]:
            self.errors.append(f"{self._current_manifest.activity_id} stop() did not finish in time")
            go()

    def _after_activity_finished(self) -> None:
        # 활동 직후에는 점수 화면 없이 음성 안내 -> 기분 체크로 바로 연결한다.
        manifest = self._current_manifest
        self.tts.speak(self.services.messages.end(manifest.messages_key, manifest.display_name))
        self.mood_check_screen.set_activity_name(manifest.display_name)
        self.stack.setCurrentWidget(self.mood_check_screen)

    # --- 기분 체크 ---
    def _on_mood_submitted(self, mood_rating: str) -> None:
        mood_check = MoodCheck(
            session_id=self.daily_session_id,
            activity_id=self._current_manifest.activity_id,
            activity_instance_id=self._current_activity_instance_id,
            mood_rating=mood_rating,
            timestamp=datetime.now().isoformat(),
        )
        append_mood_check(mood_check, self.user_id, **self._daily_kw)
        self._advance_after_activity()

    def _advance_after_activity(self) -> None:
        self.current_activity_index += 1
        if self.current_activity_index < len(self.planned_activities):
            self._start_current_activity()
        else:
            if not self.test_mode:
                self.result_gate.mark_ended(self.user_id, self.daily_session_id)  # 이제 참여 평가만 남았다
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
        save_participation_rating(record, **self._daily_kw)
        if not self.test_mode:
            self.result_gate.release(self.user_id, self.daily_session_id)  # 저장이 끝난 뒤에만 결과가 열린다

        names = self._display_names()
        completed = [r for r in self.results if r.status == "completed"]
        repository = ReportRepository(self.integration_store, include_test=self.test_mode)
        cards = {}
        for r in completed:  # 새 채점 체계의 사용자용 값(맞은 횟수, 참고 점수, 지난주 값). 기록이 없으면 None
            try:
                cards[r.activity_id] = activity_card(repository, self.user_id, r.activity_id, r.session_id, self._today())
            except Exception as error:  # noqa: BLE001 - 요약 실패가 결과 공개를 막으면 안 된다
                self.errors.append(f"{r.activity_id}: user summary not built ({error})")
                cards[r.activity_id] = None
        activity_results = [
            {"activity_id": r.activity_id, "display_name": names.get(r.activity_id, r.activity_id),
             "allocation_score": r.allocation_score,
             "display_percent": (cards.get(r.activity_id) or {}).get("percent")}
            for r in completed
        ]
        # 기존 DailySummary 스키마의 overall_score_percent는 활동 1개일 때만 그 활동 점수를 쓰고, 그 외에는 0으로 둔다
        # (활동 간 점수를 합산·평균하지 않는다). 화면은 activity_results를 활동별로 보여 준다.
        single_score = completed[0].allocation_score if len(completed) == 1 and completed[0].allocation_score is not None else 0.0
        save_daily_summary(DailySummary(
            session_id=self.daily_session_id, user_id=self.user_id, date=self._today().isoformat(),
            completed_activity_count=len(completed), overall_score_percent=single_score,
            timestamp=datetime.now().isoformat(), activity_results=activity_results,
        ), **self._daily_kw)
        self.planner.record_results(self.user_id, self._today().isoformat(), self.results)

        # 활동별 카드를 차례로 보여 준다(정수 %, 점수가 없으면 "완료"). result_panel이 있는 활동은 그 화면을 함께 쓴다.
        if self.test_mode:
            self._show_test_results()  # 중간에 끝낸 테스트 기록도 "(테스트·부분)"으로 함께 보여 준다
            return
        self.result_screen.set_activities([
            (r["display_name"],
             f"{r['display_percent']}%" if r["display_percent"] is not None
             else (f"{r['allocation_score']:.0f}%" if r["allocation_score"] is not None else "완료"),
             self._result_panels.get(r["activity_id"]), (cards.get(r["activity_id"]) or {}).get("lines", []))
            for r in activity_results
        ])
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
