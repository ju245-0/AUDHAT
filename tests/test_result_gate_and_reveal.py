"""결과 게이트: 오늘 세션이 끝났는데 참여 평가가 저장되지 않은 동안에는 오늘 결과·점수에 어떤 경로로도 접근할 수 없다.
과거 날짜 기록(홈, 내 기록)은 항상 열려 있고, 대기 중인 날짜의 자료만 가려진다. 그리고 활동별 결과 공개."""
from datetime import date

import pytest
from PyQt5.QtWidgets import QLabel, QWidget

from core.integration.result_gate import AWAITING_RATING, IN_PROGRESS, ResultGate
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


def _point(day, accuracy):
    return type("P", (), {"session_date": day, "accuracy": accuracy})()


def _records_list(controller):
    widget = controller.records_screen.participation_list
    return [widget.item(i).text() for i in range(widget.count())]


# ------------------------------------------------------------------ 게이트 자체

def test_gate_is_persisted_with_date_and_phase_and_only_the_matching_session_releases_it(tmp_path):
    gate = ResultGate(_store(tmp_path))
    assert not gate.is_locked("u1") and gate.pending_date("u1") is None and gate.phase("u1") is None
    gate.begin("u1", "S1", "2026-10-08")
    reopened = ResultGate(_store(tmp_path))  # 앱을 다시 켜도 유지
    assert reopened.is_locked("u1") and reopened.pending_date("u1") == "2026-10-08" and reopened.phase("u1") == IN_PROGRESS
    assert not gate.mark_ended("u1", "OTHER") and gate.phase("u1") == IN_PROGRESS
    assert gate.mark_ended("u1", "S1") and ResultGate(_store(tmp_path)).phase("u1") == AWAITING_RATING
    assert not gate.release("u1", "OTHER") and gate.is_locked("u1")
    assert gate.release("u1", "S1") and not gate.is_locked("u1") and not ResultGate(_store(tmp_path)).is_locked("u1")
    assert not gate.release("u1", "S1")  # 이미 풀렸다


# ------------------------------------------------------------------ 오늘 결과는 막고 과거 기록은 연다

def test_today_results_are_unreachable_before_the_rating_but_past_days_stay_open(tmp_path, recorder, monkeypatch):
    today = date(2026, 10, 8)
    # 과거(10/7)와 오늘(10/8) 점수가 모두 있는 것처럼 준비한다
    monkeypatch.setattr(screen_my_records, "accuracy_trend", lambda user_id, period: [
        _point(date(2026, 10, 7), 0.5), _point(today, 0.9)])
    monkeypatch.setattr(screen_my_records, "participation_days_in_period", lambda user_id, period: [])
    monkeypatch.setattr(screen_home, "todays_summary", lambda user_id: {
        "completed_activity_count": 3, "overall_score_percent": 0.0,
        "activity_results": [{"display_name": "받아 말하기", "allocation_score": 91.0}]})
    monkeypatch.setattr(screen_home, "date", type("D", (), {"today": staticmethod(lambda: today)}))
    controller, _tts = _controller(tmp_path, _registry(), today=lambda: today)
    _login_and_start(controller)
    assert controller.results_locked() and controller.records_hidden_date() == "2026-10-08"

    def result_stays_closed(action, label):
        action()
        assert controller.stack.currentWidget() is not controller.result_screen, label

    def check_stage(stage):
        # 결과 공개 화면은 어떤 경로로도 열리지 않는다
        result_stays_closed(lambda: controller.stack.setCurrentWidget(controller.result_screen), f"{stage}: setCurrentWidget")
        result_stays_closed(lambda: controller.stack.setCurrentIndex(controller.stack.indexOf(controller.result_screen)),
                            f"{stage}: setCurrentIndex")
        controller.result_screen.set_cards([("받아 말하기", "91%")])
        controller.result_screen.set_activities([("받아 말하기", "91%", None)])
        assert controller.result_screen.cards == [] and controller.result_screen.score_label.text() == controller.result_screen.LOCKED_TEXT
        controller.result_screen.next_button.click()
        # 과거 날짜 기록은 열려 있다: 내비게이션이 동작하고, 오늘(대기 중) 점수만 빠진다
        controller._on_bottom_nav("records")
        assert controller.stack.currentWidget() is controller.records_screen, stage
        ax = controller.records_screen.canvas.figure.axes[0]
        assert [round(y) for y in ax.lines[0].get_ydata()] == [50], stage  # 10/7만, 10/8(90)은 빠짐
        controller._on_bottom_nav("home")
        assert controller.stack.currentWidget() is controller.home_screen, stage
        assert "%" not in controller.home_screen.today_score_label.text() and "91" not in controller.home_screen.today_label.text()
        assert "참여 평가를 마친 뒤" in controller.home_screen.today_label.text(), stage

    ids = [p.activity_id for p in controller.planned_activities]
    controller._on_bottom_nav("today")  # 진행 화면으로 돌아가기 위해 현재 활동 화면을 기억해 둔다
    controller.stack.setCurrentWidget(controller._activity_window)
    check_stage("활동 시작 직후")
    for index, _ in enumerate(ids):
        controller.stack.setCurrentWidget(controller._activity_window)
        controller._runner.complete(score=80.0 + index)
        check_stage(f"활동 {index + 1} 종료 후")
        controller.stack.setCurrentWidget(controller.mood_check_screen)
        controller.mood_check_screen.next_clicked.emit("good")
    assert controller.result_gate.phase("u1") == AWAITING_RATING
    check_stage("전환 안내")
    controller._on_transition_next()
    check_stage("참여 평가 화면")
    assert any(e.startswith("blocked") for e in controller.errors)

    controller.participation_screen.submitted.emit(4, [], "")  # 저장 후에만 열린다
    assert not controller.results_locked() and controller.records_hidden_date() is None
    assert controller.stack.currentWidget() is controller.result_screen
    assert controller.result_screen.cards and "%" in controller.result_screen.score_label.text()
    controller.close()


def test_home_shows_the_unrated_session_notice_only_while_a_session_waits_for_its_rating(tmp_path, recorder):
    controller, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 8))
    controller._on_login_succeeded("u1")
    controller.home_screen.refresh()
    assert not controller.home_screen.unrated_label.isVisibleTo(controller.home_screen)  # 대기 세션 없음

    list(controller.today_plan_screen.preference_radios.values())[0].setChecked(True)
    controller.today_plan_screen.start_button.click()
    controller.home_screen.refresh()
    assert not controller.unrated_notice()  # 진행 중인 세션은 "미평가"가 아니다
    _finish_all_activities(controller)
    assert controller.result_gate.phase("u1") == AWAITING_RATING and controller.unrated_notice()
    controller._on_bottom_nav("home")
    assert controller.home_screen.unrated_label.isVisibleTo(controller.home_screen)
    assert "참여 평가" in controller.home_screen.unrated_label.text()
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(4, [], "")
    controller.result_screen.confirmed.emit()
    assert not controller.unrated_notice() and not controller.home_screen.unrated_label.isVisibleTo(controller.home_screen)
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


def test_an_unrated_session_stays_pending_after_restart_with_a_notice_and_past_days_open(tmp_path, recorder):
    first, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 8))
    _login_and_start(first)
    _finish_all_activities(first)  # 참여 평가 없이 앱 종료
    first.close()

    second, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 9))
    second._on_login_succeeded("u1")
    assert second.results_locked() and second.unrated_notice() and second.records_hidden_date() == "2026-10-08"
    second._on_bottom_nav("records")
    assert second.stack.currentWidget() is second.records_screen  # 과거 기록은 열려 있다
    second._on_bottom_nav("home")
    assert second.stack.currentWidget() is second.home_screen and second.home_screen.unrated_label.isVisibleTo(second.home_screen)
    second.stack.setCurrentWidget(second.result_screen)
    assert second.stack.currentWidget() is not second.result_screen  # 결과 공개만 막힌다
    second.close()

    # 이어서 새 세션을 끝까지 하고 평가를 저장하면 열린다
    third, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 9))
    _login_and_start(third)
    assert third.records_hidden_date() == "2026-10-09"  # 대기 세션이 새 세션으로 바뀐다
    _finish_all_activities(third)
    third._on_transition_next()
    third.participation_screen.submitted.emit(3, [], "")
    assert not third.results_locked() and third.stack.currentWidget() is third.result_screen
    third.result_screen.confirmed.emit()
    assert third.stack.currentWidget() is third.home_screen
    third.close()


def test_starting_a_new_day_session_hides_only_that_day(tmp_path, recorder, monkeypatch):
    monkeypatch.setattr(screen_my_records, "accuracy_trend", lambda user_id, period: [
        _point(date(2026, 10, 8), 0.8), _point(date(2026, 10, 9), 0.6)])
    monkeypatch.setattr(screen_my_records, "participation_days_in_period", lambda user_id, period: [])
    controller, _tts = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 8))
    _login_and_start(controller)
    _finish_all_activities(controller)
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(5, [], "")
    controller.result_screen.confirmed.emit()
    assert not controller.results_locked()
    controller._on_bottom_nav("records")
    assert [round(y) for y in controller.records_screen.canvas.figure.axes[0].lines[0].get_ydata()] == [80, 60]  # 평가 끝: 모두 보임

    controller._today = lambda: date(2026, 10, 9)
    controller._go_to_today_plan()
    list(controller.today_plan_screen.preference_radios.values())[0].setChecked(True)
    controller.today_plan_screen.start_button.click()
    assert controller.results_locked()
    controller._on_bottom_nav("records")
    assert controller.stack.currentWidget() is controller.records_screen
    assert [round(y) for y in controller.records_screen.canvas.figure.axes[0].lines[0].get_ydata()] == [80]  # 10/9만 가려진다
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
