"""10단계: 결과 게이트(참여 평가 저장 전에는 어떤 경로로도 결과·점수 화면에 접근 불가)와 활동별 결과 공개."""
import pytest
from PyQt5.QtWidgets import QLabel, QWidget

from core.integration.result_gate import ResultGate
from core.integration.storage import IntegrationStore
from test_integration_daily_flow import FakeRunner, _controller, _login_and_start, _registry, recorder  # noqa: F401
from ui.daily_flow import daily_flow_controller as dfc
from ui.daily_flow import screen_home, screen_my_records


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _finish_all_activities(controller, scores=None):
    ids = [p.activity_id for p in controller.planned_activities]
    for index, _ in enumerate(ids):
        score = scores[index] if scores else 80.0
        controller._runner.complete(score=score)
        controller.mood_check_screen.next_clicked.emit("good")
    return ids


def _protected(controller):
    return {"결과": controller.result_screen, "홈": controller.home_screen, "내 기록": controller.records_screen}


# ------------------------------------------------------------------ 게이트 자체

def test_gate_is_persisted_and_only_the_matching_session_releases_it(tmp_path):
    gate = ResultGate(_store(tmp_path))
    assert not gate.is_locked("u1")
    gate.begin("u1", "S1")
    assert gate.is_locked("u1") and ResultGate(_store(tmp_path)).is_locked("u1")  # 앱을 다시 켜도 유지
    assert not gate.release("u1", "OTHER") and gate.is_locked("u1")
    assert gate.release("u1", "S1") and not gate.is_locked("u1") and not ResultGate(_store(tmp_path)).is_locked("u1")
    assert not gate.release("u1", "S1")  # 이미 풀렸다


# ------------------------------------------------------------------ 모든 경로 차단

def test_no_path_reaches_results_scores_before_the_rating_is_saved(tmp_path, recorder, monkeypatch):
    # 점수가 있는 것처럼 데이터를 준비해 두고, 그래도 잠긴 동안은 그려지지 않는지 본다
    monkeypatch.setattr(screen_home, "todays_summary", lambda user_id: {
        "completed_activity_count": 3, "overall_score_percent": 0.0,
        "activity_results": [{"display_name": "받아 말하기", "allocation_score": 91.0}]})
    points = [type("P", (), {"session_date": __import__("datetime").date(2026, 10, 8), "accuracy": 0.9})()]
    monkeypatch.setattr(screen_my_records, "accuracy_trend", lambda user_id, period: points)
    monkeypatch.setattr(screen_my_records, "participation_days_in_period", lambda user_id, period: [])
    controller, _tts = _controller(tmp_path, _registry())
    _login_and_start(controller)
    assert controller.results_locked()

    def assert_unchanged(action, label):
        before = controller.stack.currentWidget()
        action()
        assert controller.stack.currentWidget() is before, label
        for name, screen in _protected(controller).items():
            assert controller.stack.currentWidget() is not screen, (label, name)

    stages = []  # (단계 이름, 그 단계로 가는 함수)
    ids = [p.activity_id for p in controller.planned_activities]

    def attempt_everything(stage):
        stages.append(stage)
        nav_home, nav_records = controller.home_screen.bottom_nav, controller.records_screen.bottom_nav
        assert_unchanged(lambda: controller._on_bottom_nav("home"), f"{stage}: nav home")
        assert_unchanged(lambda: controller._on_bottom_nav("records"), f"{stage}: nav records")
        assert_unchanged(lambda: nav_home.tab_selected.emit("records"), f"{stage}: home->records signal")
        assert_unchanged(lambda: nav_records.tab_selected.emit("home"), f"{stage}: records->home signal")
        assert_unchanged(lambda: controller.today_plan_screen.bottom_nav.tab_selected.emit("home"), f"{stage}: plan nav")
        for name, screen in _protected(controller).items():  # 스택에 직접 전환을 요청하는 경우
            assert_unchanged(lambda s=screen: controller.stack.setCurrentWidget(s), f"{stage}: setCurrentWidget {name}")
            assert_unchanged(lambda s=screen: controller.stack.setCurrentIndex(controller.stack.indexOf(s)),
                             f"{stage}: setCurrentIndex {name}")
        assert_unchanged(controller._on_result_confirmed, f"{stage}: result confirmed")
        # 화면 객체를 직접 불러도 점수·추이를 그리지 않는다
        controller.home_screen.refresh()
        assert "%" not in controller.home_screen.today_score_label.text() and "91" not in controller.home_screen.today_label.text()
        assert "마친 뒤" in controller.home_screen.today_label.text()
        controller.records_screen.refresh()
        assert controller.records_screen.canvas.figure.axes == []
        assert [controller.records_screen.participation_list.item(i).text()
                for i in range(controller.records_screen.participation_list.count())] == ["참여 평가를 마친 뒤에 내 기록을 볼 수 있어요"]
        controller.result_screen.set_cards([("받아 말하기", "91%")])
        controller.result_screen.set_activities([("받아 말하기", "91%", None)])
        assert controller.result_screen.cards == [] and "91" not in controller.result_screen.score_label.text()
        assert controller.result_screen.score_label.text() == controller.result_screen.LOCKED_TEXT
        controller.result_screen.next_button.click()  # 잠긴 동안은 확인을 눌러도 진행하지 않는다

    attempt_everything("활동 시작 직후")
    for index, _ in enumerate(ids):
        controller._runner.complete(score=80.0 + index)
        attempt_everything(f"활동 {index + 1} 종료 후")
        controller.mood_check_screen.next_clicked.emit("good")
    attempt_everything("전환 안내")
    controller._on_transition_next()
    attempt_everything("참여 평가 화면")
    assert controller.errors and all(e.startswith("blocked") or "aborted" in e for e in controller.errors)

    controller.participation_screen.submitted.emit(4, [], "")  # 저장 후에만 열린다
    assert not controller.results_locked()
    assert controller.stack.currentWidget() is controller.result_screen
    assert controller.result_screen.cards and "%" in controller.result_screen.score_label.text()
    controller.close()


def test_when_saving_the_rating_fails_the_results_stay_locked(tmp_path, recorder, monkeypatch):
    controller, _tts = _controller(tmp_path, _registry())
    _login_and_start(controller)
    _finish_all_activities(controller)
    controller._on_transition_next()

    def boom(rating, *a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(dfc, "save_participation_rating", boom)
    with pytest.raises(OSError):
        controller._on_participation_submitted(4, [], "")

    assert controller.results_locked() and controller.stack.currentWidget() is not controller.result_screen
    controller.stack.setCurrentWidget(controller.result_screen)
    assert controller.stack.currentWidget() is not controller.result_screen
    controller.close()


def test_an_unrated_session_stays_locked_after_restart_until_the_next_rating(tmp_path, recorder):
    first, _tts = _controller(tmp_path, _registry())
    _login_and_start(first)
    _finish_all_activities(first)  # 참여 평가 없이 앱 종료
    first.close()

    second, _tts = _controller(tmp_path, _registry())
    second._on_login_succeeded("u1")
    assert second.results_locked()
    second._on_bottom_nav("records")
    assert second.stack.currentWidget() is not second.records_screen
    second.close()

    # 이어서 새 세션을 끝까지 하고 평가를 저장하면 열린다
    third, _tts = _controller(tmp_path, _registry())
    _login_and_start(third)
    _finish_all_activities(third)
    third._on_transition_next()
    third.participation_screen.submitted.emit(3, [], "")
    assert not third.results_locked() and third.stack.currentWidget() is third.result_screen
    third.result_screen.confirmed.emit()
    assert third.stack.currentWidget() is third.home_screen
    third._on_bottom_nav("records")
    assert third.stack.currentWidget() is third.records_screen
    third.close()


def test_starting_a_new_day_session_locks_the_results_again(tmp_path, recorder):
    from datetime import date

    controller, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 8))
    _login_and_start(controller)
    _finish_all_activities(controller)
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(5, [], "")
    controller.result_screen.confirmed.emit()
    assert not controller.results_locked()

    controller._today = lambda: date(2026, 10, 9)
    controller._go_to_today_plan()
    list(controller.today_plan_screen.preference_radios.values())[0].setChecked(True)
    controller.today_plan_screen.start_button.click()
    assert controller.results_locked()
    controller._on_bottom_nav("home")
    assert controller.stack.currentWidget() is not controller.home_screen
    controller.close()


# ------------------------------------------------------------------ 결과 공개

class PanelRunner(FakeRunner):
    """result_panel()이 있는 활동(청기백기 trial 표 같은 것)."""

    def result_panel(self):
        return QLabel(f"PANEL:{self.plan.activity_id}")


def _registry_with_panel(panel_activity):
    from core.integration.manifests import build_manifest
    from core.integration.registry import ActivityRegistry

    FakeRunner.log = []
    registry = ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"):
        cls = PanelRunner if activity_id == panel_activity else FakeRunner
        registry.register(build_manifest(activity_id), lambda plan, services, c=cls: c(plan, services))
    registry.register(build_manifest("song_word"))
    return registry


def test_cards_are_revealed_one_by_one_with_integer_percent_or_done_and_the_activity_panel(tmp_path, recorder):
    FakeRunner.log = []
    registry = _registry_with_panel("cheonggi_baekgi")
    controller, _tts = _controller(tmp_path, registry)
    controller._on_login_succeeded("u1")
    # 계획에 청기백기가 들어 있도록 선호 선택과 무관하게 오늘의 활동을 확인한다
    plan_ids = list(controller._today_plan.activities)
    if "cheonggi_baekgi" not in plan_ids:
        controller.close()
        pytest.skip("오늘의 3개에 청기백기가 없는 날짜")
    list(controller.today_plan_screen.preference_radios.values())[0].setChecked(True)
    controller.today_plan_screen.start_button.click()
    scores = {plan_ids[0]: 81.6, plan_ids[1]: None, plan_ids[2]: 40.2}
    for activity_id in plan_ids:
        controller._runner.complete(score=scores[activity_id])
        controller.mood_check_screen.next_clicked.emit("ok")
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(4, [], "")

    screen = controller.result_screen
    names = controller._display_names()
    expected = [(names[plan_ids[0]], "82%"), (names[plan_ids[1]], "완료"), (names[plan_ids[2]], "40%")]
    assert screen.cards == expected  # 정수 %, 점수가 없으면 "완료", 계획 순서
    seen = []
    for step in range(3):
        seen.append(screen.score_label.text())
        panel_expected = "cheonggi_baekgi" == plan_ids[step]
        panels = screen.findChildren(QLabel, options=__import__("PyQt5.QtCore", fromlist=["Qt"]).Qt.FindChildrenRecursively)
        shown_panels = [p.text() for p in panels if p.text().startswith("PANEL:")]
        assert (shown_panels == ["PANEL:cheonggi_baekgi"]) == panel_expected, (step, shown_panels)
        if step < 2:
            screen.next_button.click()
    assert seen == [f"{n}: {t}" for n, t in expected]
    assert not any("종합" in t or "평균" in t or "합계" in t for t in seen)
    assert controller.stack.currentWidget() is screen
    screen.next_button.click()  # 마지막 카드의 "확인"
    assert controller.stack.currentWidget() is controller.home_screen
    controller.close()
