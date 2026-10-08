from datetime import date, datetime

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QLabel, QRadioButton, QWidget

from activities.dictation import repository as dictation_repository
from core.integration import config as integration_config
from core.integration.bootstrap import build_registry
from core.integration.contracts import ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.services import build_services
from core.integration.storage import IntegrationStore
from ui.daily_flow import daily_flow_controller as dfc
from ui.daily_flow.daily_flow_controller import DailyFlowController

_APP = QApplication.instance() or QApplication([])


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


class Recorder:
    def __init__(self):
        self.events = []
        self.moods, self.plans, self.ratings, self.summaries = [], [], [], []


@pytest.fixture
def recorder(monkeypatch):
    rec = Recorder()
    monkeypatch.setattr(dfc, "append_mood_check", lambda mood, user_id, *a, **k: rec.moods.append(mood))
    monkeypatch.setattr(dfc, "save_today_plan", lambda plan, *a, **k: rec.plans.append(plan))
    monkeypatch.setattr(dfc, "save_participation_rating", lambda r, *a, **k: rec.ratings.append(r))
    monkeypatch.setattr(dfc, "save_daily_summary", lambda s, *a, **k: rec.summaries.append(s))
    monkeypatch.setattr("core.daily.daily_aggregates.list_daily_summaries_for_user", lambda user_id: [])
    return rec


def _result(runner, status="completed", score=80.0):
    plan = runner.plan
    return ActivitySessionResult(
        plan.activity_id, f"S_{plan.activity_id}", plan.day_session_id, plan.user_id, status, plan.block_count,
        plan.block_count if status == "completed" else 0, "2026-10-08T10:00:00", "2026-10-08T10:05:00", 300.0, score,
        "test", QualitySummary(), None, None, {}, "t-1")


class FakeRunner(ActivityRunner):
    log = None

    def __init__(self, plan, services, hang_on_stop=False):
        super().__init__(plan)
        self._widget = QWidget()
        self.hang_on_stop = hang_on_stop
        self.result = None
        FakeRunner.log.append(("create", plan.activity_id))

    def widget(self):
        return self._widget

    def _do_start(self):
        FakeRunner.log.append(("start", self.plan.activity_id))

    def _do_stop(self):
        FakeRunner.log.append(("stop", self.plan.activity_id))

    def stop(self):
        if self.hang_on_stop:  # stopped 시그널을 내지 않는 고장 난 활동
            FakeRunner.log.append(("stop-hang", self.plan.activity_id))
            return
        super().stop()

    def complete(self, score=80.0):
        self.result = _result(self, "completed", score)
        self.emit_finished(self.result)

    def abort(self, reason="device lost"):
        self.result = _result(self, "partial", None)
        self.emit_aborted(reason)


def _registry(hang=()):
    FakeRunner.log = []
    registry = ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"):
        registry.register(
            build_manifest(activity_id),
            lambda plan, services, h=activity_id in hang: FakeRunner(plan, services, hang_on_stop=h),
        )
    registry.register(build_manifest("song_word"))
    return registry


def _controller(tmp_path, registry, today=lambda: date(2026, 10, 8)):
    tts = FakeTTS()
    controller = DailyFlowController(
        tts, None, registry=registry, services=build_services(tts=tts),
        integration_store=IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews"), today=today,
    )
    return controller, tts


def _login_and_start(controller, choose=0):
    controller._on_login_succeeded("u1")
    screen = controller.today_plan_screen
    radio = list(screen.preference_radios.values())[choose]
    radio.setChecked(True)
    screen.start_button.click()


def test_today_plan_shows_three_names_and_a_preference_question_without_reasons(tmp_path, recorder):
    controller, _tts = _controller(tmp_path, _registry())
    controller._on_login_succeeded("u1")
    screen = controller.today_plan_screen

    assert controller.stack.currentWidget() is screen
    names = screen.activity_list_label.text().split(chr(10))
    assert len(names) == 3 and set(names) <= {"받아 말하기", "기억하고 답변하기", "청기백기", "목소리 반응하기"}
    assert "노래 속 단어 찾기" not in screen.activity_list_label.text()  # 비활성 활동 제외
    assert screen.adjustment_caption.text() == "오늘 가장 마음에 드는 활동을 골라주세요."
    assert not screen.start_button.isEnabled()  # 고르기 전에는 시작할 수 없다
    labels = [w.text() for w in screen.findChildren(QLabel)]
    assert not any(t in labels for t in ("조금", "보통", "많이"))  # 분량 조절 UI 없음(PREFERENCE_ADJUSTS_VOLUME=False)
    assert not any(r.text() in ("조금", "보통", "많이") for r in screen.findChildren(QRadioButton))
    controller.close()


def test_full_flow_sequence_with_no_score_screen_during_activities(tmp_path, recorder):
    controller, tts = _controller(tmp_path, _registry())
    visited = []
    controller.stack.currentChanged.connect(lambda i: visited.append(controller.stack.widget(i)))
    _login_and_start(controller)
    plan_ids = [p.activity_id for p in controller.planned_activities]
    assert len(plan_ids) == 3 and len(recorder.plans) == 1

    for index, activity_id in enumerate(plan_ids):
        runner = controller._runner
        assert runner.plan.activity_id == activity_id and controller.stack.currentWidget() is runner.widget()
        assert runner.plan.settings_snapshot["volume"]["blocks"] >= 1  # 사용한 분량이 계획에 기록된다
        assert controller.result_screen not in visited  # 활동 중간에는 결과 화면이 뜨지 않는다
        runner.complete(score=70.0 + index)
        # stop()이 끝난 뒤에만 음성 -> 기분 체크
        assert FakeRunner.log[-1] == ("stop", activity_id)
        assert tts.spoken[-1].endswith("를 마쳤습니다. 수고하셨습니다.")
        assert controller.stack.currentWidget() is controller.mood_check_screen
        controller.mood_check_screen.next_clicked.emit("good")

    assert controller.stack.currentWidget() is controller.transition_screen
    assert controller.result_screen not in visited
    controller._on_transition_next()
    assert controller.stack.currentWidget() is controller.participation_screen
    controller.participation_screen.submitted.emit(4, ["집중해서 참여했어요"], "")

    assert controller.stack.currentWidget() is controller.result_screen
    screen = controller.result_screen
    assert len(screen.cards) == 3 and all(text.endswith("%") for _name, text in screen.cards)  # 이름 + 정수 %
    shown = []
    for step in range(3):  # 활동별 카드를 한 장씩 차례로 보여 준다(한 화면에 합쳐 보여 주지 않음)
        shown.append(screen.score_label.text())
        assert len(screen.score_label.text().split(chr(10))) == 1 and screen.next_button.text() == ("다음" if step < 2 else "확인")
        if step < 2:
            screen.next_button.click()
    assert shown == [f"{name}: {text}" for name, text in screen.cards]
    assert not any("오늘의 결과" in t or "종합" in t for t in shown)
    assert [m.activity_id for m in recorder.moods] == plan_ids and len(recorder.ratings) == 1
    summary = recorder.summaries[0]
    assert summary.completed_activity_count == 3 and summary.overall_score_percent == 0.0  # 합산·평균을 만들지 않는다
    assert [r["activity_id"] for r in summary.activity_results] == plan_ids
    controller.result_screen.confirmed.emit()
    assert controller.stack.currentWidget() is controller.home_screen
    controller.close()


def test_next_activity_starts_only_after_the_previous_runner_stopped(tmp_path, recorder):
    controller, _tts = _controller(tmp_path, _registry())
    _login_and_start(controller)
    first = controller._runner.plan.activity_id
    controller._runner.complete()
    controller.mood_check_screen.next_clicked.emit("ok")

    order = [event for event in FakeRunner.log if event[0] in ("start", "stop")]
    assert order[0][0] == "start" and order[1] == ("stop", first) and order[2][0] == "start"
    controller.close()


def test_stop_that_never_finishes_is_logged_and_the_flow_continues(tmp_path, recorder, monkeypatch):
    monkeypatch.setattr(integration_config, "STOP_WAIT_SECONDS", 0.05)
    registry = _registry(hang=("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"))
    controller, _tts = _controller(tmp_path, registry)
    _login_and_start(controller)

    controller._runner.complete()
    assert controller.stack.currentWidget() is not controller.mood_check_screen  # 아직 stop 대기 중
    QTest.qWait(200)

    assert controller.stack.currentWidget() is controller.mood_check_screen
    assert any("did not finish in time" in e for e in controller.errors)
    controller.close()


def test_aborted_activity_keeps_going_without_stalling_on_a_screen(tmp_path, recorder):
    controller, tts = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = [p.activity_id for p in controller.planned_activities]

    controller._runner.abort("microphone unavailable")
    assert controller._runner.plan.activity_id == ids[1]  # 기분 체크 없이 바로 다음 활동
    assert tts.spoken == [] and any("aborted" in e for e in controller.errors)
    controller._runner.complete()
    controller.mood_check_screen.next_clicked.emit("ok")
    controller._runner.abort()
    assert controller.stack.currentWidget() is controller.transition_screen  # 마지막 활동이 aborted여도 진행
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(3, [], "")

    assert len(recorder.summaries[0].activity_results) == 1  # completed만 결과에 표시
    assert controller.stack.currentWidget() is controller.result_screen
    controller.close()


def _registry3():
    FakeRunner.log = []
    registry = ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi"):
        registry.register(build_manifest(activity_id), lambda plan, services: FakeRunner(plan, services))
    registry.register(build_manifest("song_word"))
    return registry


def test_preference_streak_hides_the_activity_from_choices_but_it_is_still_performed(tmp_path, recorder):
    favorite = "dictation"
    for day in range(1, 5):
        controller, _tts = _controller(tmp_path, _registry3(), today=lambda d=day: date(2026, 10, 4 + d))
        controller._on_login_succeeded("u1")
        screen = controller.today_plan_screen
        assert set(controller._today_plan.activities) == {"dictation", "recall_answer", "cheonggi_baekgi"}
        if day <= 3:
            assert favorite in screen.preference_radios
        else:
            # 같은 활동을 3번 연속 고른 다음 선택 기회: 선택지에서만 빠지고 오늘 수행은 한다
            assert favorite not in screen.preference_radios
            assert screen.activity_list_label.text().count("받아 말하기") == 1
        choice = favorite if day <= 3 else "recall_answer"
        screen.preference_radios[choice].setChecked(True)
        screen.start_button.click()
        assert favorite in [p.activity_id for p in controller.planned_activities]
        controller.close()


def test_flow_with_only_dictation_registered_matches_the_previous_flow(tmp_path, recorder, monkeypatch):
    from integration_helpers import install_fake_dictation

    calls, sessions = install_fake_dictation(monkeypatch, tmp_path)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    full = build_registry(store=store, dictation={"sessions_dir": sessions})
    registry = ActivityRegistry()  # "dictation만 등록된 상태"에서 기존 흐름과 같은지 확인한다
    registry.register(full.get("dictation").manifest, full.get("dictation").runner_factory)
    tts = FakeTTS()
    controller = DailyFlowController(tts, object(), registry=registry, services=build_services(tts=tts, stt=object()),
                                     integration_store=store, today=lambda: date(2026, 10, 8))
    visited = []
    controller.stack.currentChanged.connect(lambda i: visited.append(controller.stack.widget(i)))

    controller._on_login_succeeded("u1")
    assert controller.today_plan_screen.activity_list_label.text() == "받아 말하기"
    controller.today_plan_screen.preference_radios["dictation"].setChecked(True)
    controller.today_plan_screen.start_button.click()
    window = controller._runner.widget()
    assert controller.stack.currentWidget() is window  # 시작하기 버튼을 기다리는 기존 시작 화면
    assert len(window._sentences) == 6 and window.batch_size == 2

    window._on_start_clicked()  # 사용자가 시작하기를 누름
    QCoreApplication.processEvents()

    assert calls["checkpoints"] == [(1, 3), (2, 3)]  # 체크포인트 "n / 전체 블록"이 분량 config를 따른다
    assert controller.stack.currentWidget() is controller.mood_check_screen  # 점수 화면 없이 곧바로
    assert tts.spoken[-1] == "받아 말하기를 마쳤습니다. 수고하셨습니다."
    assert controller.result_screen not in visited
    controller.mood_check_screen.next_clicked.emit("good")
    assert controller.stack.currentWidget() is controller.transition_screen
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(5, [], "")

    assert controller.stack.currentWidget() is controller.result_screen
    assert controller.result_screen.score_label.text() == "받아 말하기: 100%"
    assert recorder.summaries[0].activity_results[0]["activity_id"] == "dictation"
    assert recorder.moods[0].activity_id == "dictation"
    assert controller.errors == []
    controller.close()


def test_home_shows_per_activity_results_even_for_a_single_activity(monkeypatch):
    from ui.daily_flow.screen_home import HomeScreen

    monkeypatch.setattr("ui.daily_flow.screen_home.todays_summary", lambda user_id: {
        "completed_activity_count": 1, "overall_score_percent": 82.0,
        "activity_results": [{"activity_id": "dictation", "display_name": "받아 말하기", "allocation_score": 82.0}]})
    monkeypatch.setattr("ui.daily_flow.screen_home.current_streak_days", lambda user_id: 1)
    monkeypatch.setattr("ui.daily_flow.screen_home.this_week_participation", lambda user_id: [False] * 7)
    screen = HomeScreen()
    screen.set_user("u1")

    assert screen.today_score_label.text() == "받아 말하기 82%"  # 활동 수와 관계없이 활동별 표시(예외 없음)


def test_daily_flow_with_the_registered_real_adapters_shows_all_of_them(tmp_path, recorder):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    tts = FakeTTS()
    controller = DailyFlowController(tts, object(), registry=build_registry(store=store),
                                     services=build_services(tts=tts, stt=object()), integration_store=store,
                                     today=lambda: date(2026, 10, 8))
    controller._on_login_succeeded("u1")

    assert controller.today_plan_screen.activity_list_label.text().split(chr(10)) == ["받아 말하기", "기억하고 답변하기", "청기백기"]
    assert list(controller.today_plan_screen.preference_radios) == ["dictation", "recall_answer", "cheonggi_baekgi"]
    controller.close()
