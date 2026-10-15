"""테스트 모드: 켜는 방법, 띠·컨트롤 패널, 네 활동의 중간 종료 저장, 일반 데이터 비오염, 이중 호출 방지."""
import json
from datetime import date, datetime

import pytest
from PyQt5.QtCore import Qt
from PyQt5.QtGui import QInputMethodEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QMessageBox

from activities.dictation import repository as dictation_repository
from cheonggi_baekgi_helpers import correct_presses, next_trial, start_session
from core.integration import test_mode as tm
from core.integration.adapters.recall_answer import RecallAnswerRunner  # noqa: F401
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.contracts import ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.overall import build_overall
from core.integration.registry import ActivityRegistry
from core.integration.schema import CommonTrial
from core.integration.services import build_services
from core.integration.storage import DATA_DIR, IntegrationStore, ReportRepository
from test_integration_dictation_adapter import _trial
from test_integration_four_activities_flow import _hardware_factories
from test_integration_daily_flow import FakeRunner, FakeTTS, _registry
from ui.counselor.main_window import CounselorMainWindow
from ui.daily_flow.daily_flow_controller import DailyFlowController

_APP = QApplication.instance() or QApplication([])
USER = "tm_user_9"  # 저장소 루트(data/)와 겹치지 않는 사용자 이름: 일반 저장소 비오염 확인용
ACTIVITIES = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response")


# ------------------------------------------------------------------ 켜는 방법 · 띠 · 패널

def test_test_mode_is_enabled_only_by_flag_or_environment_variable():
    assert not tm.is_test_mode(["daily_main.py"], {})
    assert tm.is_test_mode(["daily_main.py", "--test-mode"], {})
    assert tm.is_test_mode(["daily_main.py"], {"AUDHAT_TEST_MODE": "1"})
    assert tm.is_test_mode(["daily_main.py"], {"AUDHAT_TEST_MODE": "true"})
    assert not tm.is_test_mode(["daily_main.py"], {"AUDHAT_TEST_MODE": "0"})
    assert not tm.is_test_mode(["daily_main.py", "--other"], {"AUDHAT_TEST_MODE": ""})


def _fake_controller(tmp_path, test_mode, today=date(2026, 10, 8)):
    tts = FakeTTS()
    controller = DailyFlowController(
        tts, None, registry=_registry(), services=build_services(tts=tts),
        integration_store=IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews"),
        today=lambda: today, test_mode=test_mode, test_root=tmp_path / "test_mode")
    return controller, tts


def _start_first_activity(controller):
    controller._on_login_succeeded(USER)
    list(controller.today_plan_screen.preference_radios.values())[0].setChecked(True)
    controller.today_plan_screen.start_button.click()


def test_banner_and_control_panel_exist_only_in_test_mode_and_only_during_an_activity(tmp_path, monkeypatch):
    from ui.daily_flow import daily_flow_controller as dfc

    # 일반 모드 컨트롤러는 실제 data/daily에 쓰므로 이 테스트에서는 기록 함수를 막아 둔다
    for name in ("append_mood_check", "save_today_plan", "save_participation_rating", "save_daily_summary"):
        monkeypatch.setattr(dfc, name, lambda *a, **k: None)
    normal, _ = _fake_controller(tmp_path / "n", False)
    _start_first_activity(normal)
    assert not normal.test_banner.isVisibleTo(normal) and not normal.test_panel.isVisibleTo(normal)
    normal._test_leave("home")  # 일반 모드에서는 아무 일도 하지 않는다
    assert normal.stack.currentWidget() is normal._activity_window
    normal.close()

    controller, _ = _fake_controller(tmp_path / "t", True)
    assert controller.test_banner.text() == "테스트 모드" and controller.test_banner.isVisibleTo(controller)
    assert not controller.test_panel.isVisibleTo(controller)  # 로그인 화면
    _start_first_activity(controller)
    assert controller.stack.currentWidget() is controller._activity_window and controller.test_panel.isVisibleTo(controller)
    assert [b.text() for b in controller.test_buttons.values()] == [
        "여기까지 저장하고 다음 활동", "결과 확인 창으로", "상담가 화면으로", "홈으로"]
    assert all(b.focusPolicy() == Qt.NoFocus for b in controller.test_buttons.values())  # 활동의 키 입력을 가로채지 않는다
    controller._runner.complete()
    assert not controller.test_panel.isVisibleTo(controller)  # 활동 화면이 아니면 숨는다
    assert controller.test_banner.isVisibleTo(controller)  # 띠는 모든 화면에 남는다
    controller.close()


def test_buttons_stop_the_activity_and_go_to_next_results_home_or_counselor(tmp_path):
    for action, expect in (("next", "next"), ("results", "result"), ("home", "home"), ("counselor", "result")):
        controller, _ = _fake_controller(tmp_path / action, True)
        _start_first_activity(controller)
        first = controller._runner.plan.activity_id
        controller.test_buttons[action].click()
        assert ("stop", first) in FakeRunner.log
        if expect == "next":
            assert controller._runner.plan.activity_id != first and controller.stack.currentWidget() is controller._activity_window
        elif expect == "result":
            assert controller.stack.currentWidget() is controller.result_screen
        else:
            assert controller.stack.currentWidget() is controller.home_screen
        if action == "counselor":
            assert len(controller.counselor_windows) == 1
            window = controller.counselor_windows[0]
            assert window.test_mode and window.test_banner.isVisibleTo(window)
            window.close()
        controller.close()


def test_test_mode_skips_the_gate_and_the_rating_wait_and_writes_nothing_to_the_normal_store(tmp_path):
    controller, _ = _fake_controller(tmp_path, True)
    normal_files_before = sorted(p.name for p in (DATA_DIR / "daily").glob("*")) if (DATA_DIR / "daily").exists() else []
    _start_first_activity(controller)
    assert not controller.results_locked() and controller.records_hidden_date() is None and not controller.unrated_notice()
    for _ in controller.planned_activities:
        controller._runner.complete()
        controller.mood_check_screen.next_clicked.emit("good")
    assert not controller.results_locked()
    controller._on_transition_next()
    controller.participation_screen.submitted.emit(4, [], "")
    assert controller.stack.currentWidget() is controller.result_screen  # 평가 후 결과 공개까지 그대로
    # 일반 모드의 대기 상태 파일을 만들거나 바꾸지 않는다(테스트 저장소에도 만들지 않는다)
    assert not (tmp_path / "data" / USER / "plans" / "result_gate.json").exists()
    assert not (DATA_DIR / USER).exists()
    # 자기보고·하루 요약은 테스트 폴더에만 쓴다
    assert list((tmp_path / "test_mode" / "daily" / USER).glob("participation_*.json"))
    assert list((tmp_path / "test_mode" / "daily" / USER).glob("mood_checks_*.json"))
    assert not (DATA_DIR / "daily" / USER).exists()
    after = sorted(p.name for p in (DATA_DIR / "daily").glob("*")) if (DATA_DIR / "daily").exists() else []
    assert after == normal_files_before
    controller.close()


# ------------------------------------------------------------------ 네 활동의 중간 종료

def _mid_run_setup(tmp_path, monkeypatch, activity_id):
    """한 활동만 등록한 테스트 모드 컨트롤러와, 활동을 중간까지 진행시키는 함수를 돌려준다. (controller, advance, expected_trials)"""
    state = {"hardware": {}, "waiting": threading_event(), "log": None}
    tts = FakeTTS()
    sessions = tmp_path / "activity_raw"

    def registry_builder(store):
        full = build_registry(store=store, dictation={"sessions_dir": sessions / "dictation"},
                              recall_answer={"sessions_dir": sessions / "recall"})
        cheonggi_factory, voice_factory = _hardware_factories(tmp_path, monkeypatch, store, state["hardware"])
        registry = ActivityRegistry()
        entry = full.get(activity_id)
        factory = entry.runner_factory
        if activity_id == "cheonggi_baekgi":
            factory = cheonggi_factory
        elif activity_id == "voice_response":
            factory = voice_factory
        elif activity_id == "recall_answer":
            def factory(plan, services, inner=entry.runner_factory):
                runner = inner(plan, services)
                _wire_recall_waiting(runner, state)
                return runner
        registry.register(entry.manifest, factory, entry.report_adapter)
        registry.register(build_manifest("song_word"))
        return registry

    if activity_id == "dictation":
        def fake_run_trial(sentence, tts, stt, session_timer, session_id, user_id, trial_index, block_index,
                           abort_event=None, **kwargs):
            if trial_index == 2:  # 두 번째 문항에서 "듣는 중"으로 멈춰 있다
                state["waiting"].set()
                abort_event.wait(10)
            return _trial(sentence, trial_index, block_index, session_id, user_id)

        monkeypatch.setattr("ui.dictation_session_worker.run_trial", fake_run_trial)
        monkeypatch.setattr("ui.dictation_session_worker.save_trial",
                            lambda trial: dictation_repository.save_trial(trial, sessions / "dictation"))
        monkeypatch.setattr("ui.dictation_session_worker.save_session_summary",
                            lambda summary: dictation_repository.save_session_summary(summary, sessions / "dictation"))
        monkeypatch.setattr(QMessageBox, "question", staticmethod(lambda *a, **k: pytest.fail("modal dialog must not appear")))
    if activity_id == "recall_answer":
        monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)

    controller = DailyFlowController(
        tts, object(), registry_builder=registry_builder, services=build_services(tts=tts, stt=object()),
        today=lambda: date(2026, 10, 8), test_mode=True, test_root=tmp_path / "test_mode")
    _start_first_activity(controller)
    runner = controller._runner
    assert runner.plan.activity_id == activity_id

    def advance():
        window = runner.widget()
        if activity_id == "cheonggi_baekgi":
            window, ft, pb = state["hardware"][runner]
            start_session(window)
            for planned in window.plan[:3]:  # 연습 2 + 본 1
                next_trial(window, ft, pb, correct_presses(planned.item))
            for _ in range(100):
                if len(pb.played) > 3:
                    break
                ft.advance_to(ft.now + 100)
            return 1
        if activity_id == "voice_response":
            window.entry_screen.start_button.click()
            for _ in range(2000):
                _APP.processEvents()
                if window._awaiting_cue_choice:
                    if window.worker.events:  # 첫 문제를 끝내고 두 번째 문제의 안내 선택을 기다린다
                        break
                    window._on_cue_choice(False)
                QTest.qWait(2)
            assert window.worker.events
            return sum(1 for e in window.worker.events if e.is_transition and e.primary_outcome is not None)
        if activity_id == "dictation":
            window._on_start_clicked()  # 진짜 QThread 시작
            assert state["waiting"].wait(5)
            return 1
        if activity_id == "recall_answer":
            window.worker.answer_window_started  # noqa: B018 (연결은 factory에서 했다)
            window.activity_screen.start_button.click()
            for _ in range(200):
                if state["waiting"].is_set():
                    break
                QTest.qWait(25)
            assert state["waiting"].is_set()
            return 1
        raise AssertionError(activity_id)

    return controller, advance


def threading_event():
    import threading

    return threading.Event()


def _wire_recall_waiting(runner, state):
    from test_integration_recall_adapter import _correct

    window = runner.widget()
    window.audio_sequence._wait = lambda _seconds: None
    screen = window.activity_screen
    screen.response_submitted.connect(window.worker.submit_response)
    questions = window._ordered_questions()
    count = [0]

    def on_window(_t0):
        count[0] += 1
        if count[0] == 1:  # 첫 질문은 정답을 입력하고, 두 번째 질문에서 입력 대기 중으로 멈춘다
            event = QInputMethodEvent()
            event.setCommitString(_correct(questions[0]))
            QApplication.sendEvent(screen.answer_input, event)
            QTest.keyClick(screen.answer_input, Qt.Key_Return)
        else:
            state["waiting"].set()

    window.worker.answer_window_started.connect(on_window)


def _saved_results(controller):
    return sorted((controller.test_root / "data").rglob("result.json"))


@pytest.mark.parametrize("activity_id", ACTIVITIES)
def test_each_of_the_four_activities_saves_the_trials_done_so_far_as_a_test_aborted_record(tmp_path, monkeypatch, activity_id):
    controller, advance = _mid_run_setup(tmp_path, monkeypatch, activity_id)
    expected = advance()

    controller.test_buttons["next"].click()
    QTest.qWait(50)
    _APP.processEvents()

    files = _saved_results(controller)
    assert len(files) == 1, files  # 중복 저장 없음
    payload = json.loads(files[0].read_text(encoding="utf-8"))
    assert payload["activity_id"] == activity_id and payload["user_id"] == USER
    assert payload["test_mode"] is True and payload["partial"] is True and payload["status"] == "aborted"
    assert payload["completed_trials"] == expected and payload["settings_snapshot"]["test_mode"] is True
    assert files[0].is_relative_to(controller.test_root)  # 별도 위치
    # 같은 날 같은 활동의 보조 폴더(`활동-세션id`)가 생기지 않았다
    assert not list((controller.test_root / "data").glob(f"*/*/{activity_id}-*"))
    # 일반 저장소에는 아무것도 없다
    assert not (DATA_DIR / USER).exists()
    # 마지막 활동이었으므로 결과 확인 창으로 가고, 중간에 끝난 기록은 "(테스트·부분)"으로 표시된다
    assert controller.stack.currentWidget() is controller.result_screen
    name, text = controller.result_screen.cards[0]
    assert "(테스트·부분)" in text and f"{expected}개" in text
    controller.close()


def test_pressing_buttons_twice_or_different_buttons_saves_only_one_record(tmp_path, monkeypatch):
    saves = []
    original = IntegrationStore.save_activity_result

    def counting(self, *args, **kwargs):
        saves.append(args[1].session_id)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(IntegrationStore, "save_activity_result", counting)
    controller, advance = _mid_run_setup(tmp_path, monkeypatch, "cheonggi_baekgi")
    advance()
    runner = controller._runner

    controller.test_buttons["next"].click()
    controller.test_buttons["next"].click()
    controller._test_leave("results")
    controller._test_leave("home")
    runner.stop()
    runner.stop()
    QTest.qWait(50)
    _APP.processEvents()

    assert len(saves) == 1 and len(_saved_results(controller)) == 1
    assert controller.stack.currentWidget() is controller.result_screen  # 첫 요청만 처리됐다
    assert len(controller.results) == 1
    controller.close()


# ------------------------------------------------------------------ 일반 모드에서의 비노출

def _save_test_record(store, user=USER, partial=True):
    result = ActivitySessionResult(
        "cheonggi_baekgi", "SESSION_T1", "DAY_T", user, "partial", 2, 0, "2026-10-08T10:00:00", "2026-10-08T10:03:00",
        180.0, 55.0, "x", QualitySummary(total_trials=3), None, None, {"test_mode": True}, "cb-0.2")
    trials = [CommonTrial(user, "SESSION_T1", "DAY_T", "cheonggi_baekgi", i, 1, score=100.0,
                         detail={"dsl": "F1,J2", "target_events": "F","response_events": "F"}) for i in (1, 2)]
    store.save_activity_result("2026-10-08", result, trials, None)


def test_test_records_never_appear_in_the_normal_counselor_overall_tab_or_repository(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    _save_test_record(store)
    payload = json.loads(next((tmp_path / "data").rglob("result.json")).read_text(encoding="utf-8"))
    assert payload["test_mode"] is True and payload["partial"] is True and payload["status"] == "aborted"
    assert payload["completed_trials"] == 2

    normal = ReportRepository(store)
    assert normal.list_sessions(USER, "cheonggi_baekgi") == [] and not normal.has_data(USER, "cheonggi_baekgi")
    with pytest.raises(KeyError):
        normal.load(USER, "cheonggi_baekgi", "SESSION_T1")
    service = build_report_service(build_registry(store=store), store)
    tab = next(t for t in service.tabs(USER) if t.activity_id == "cheonggi_baekgi")
    assert tab.enabled and not tab.has_data and tab.test_only  # 탭은 열리지만 일반 화면에는 테스트 기록이 없다
    assert service.sessions(USER, "cheonggi_baekgi") == []
    overall = build_overall(service, USER)
    assert all(q.sessions == 0 for q in overall.quality_rows) and overall.day_rows == []
    win = CounselorMainWindow(USER, None, service=service, daily_dir=tmp_path / "daily")
    try:
        assert not win.test_banner.isVisibleTo(win) and win.tab_buttons["cheonggi_baekgi"].isEnabled()
        win.select_activity("cheonggi_baekgi")
        assert "기록 없음" in win.stack.currentWidget().text() and "test mode 화면에서 확인하세요" in win.stack.currentWidget().text()
    finally:
        win.close()


def test_test_records_are_shown_with_the_partial_label_in_the_test_mode_counselor_window(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    _save_test_record(store)
    service = build_report_service(build_registry(store=store), store, include_test=True)
    win = CounselorMainWindow(USER, None, service=service, test_mode=True, daily_dir=tmp_path / "daily")
    try:
        assert win.test_banner.text() == "테스트 모드" and win.test_banner.isVisibleTo(win)
        assert win.tab_buttons["cheonggi_baekgi"].isEnabled()
        win.select_activity("cheonggi_baekgi")
        assert "(테스트·부분)" in win.session_selector.itemText(0)
        overall = build_overall(service, USER)
        assert [q.status_counts for q in overall.quality_rows if q.activity_id == "cheonggi_baekgi"] == [{"test_partial": 1}]
    finally:
        win.close()


# ------------------------------------------------------------------ 원하는 활동 선택 (테스트 모드)
def test_test_mode_lets_you_pick_which_activities_to_run_and_the_normal_mode_has_no_picker(tmp_path):
    normal, _ = _fake_controller(tmp_path / "n", False)
    assert normal.today_plan_screen.test_picker is None
    normal.close()

    controller, _ = _fake_controller(tmp_path / "t", True)
    controller._on_login_succeeded(USER)
    picker = controller.today_plan_screen
    assert picker.test_picker is not None and set(picker.test_checkboxes) == {"dictation", "recall_answer", "cheonggi_baekgi", "voice_response"}
    assert not picker.test_run_button.isEnabled()
    picker.test_checkboxes["voice_response"].setChecked(True)
    picker.test_checkboxes["dictation"].setChecked(True)  # 고른 순서대로 실행한다
    assert picker.test_run_button.isEnabled()
    picker.test_run_button.click()
    assert [p.activity_id for p in controller.planned_activities] == ["voice_response", "dictation"]
    assert controller._runner.plan.activity_id == "voice_response" and controller.test_panel.isVisibleTo(controller)
    assert controller._runner.plan.settings_snapshot["test_mode"] is True
    controller.test_buttons["next"].click()  # 중단 -> 다음 활동
    assert controller._runner.plan.activity_id == "dictation"
    controller.test_buttons["results"].click()  # 중단 -> 결과 확인 창
    assert controller.stack.currentWidget() is controller.result_screen
    assert not (tmp_path / "t" / "test_mode" / "data" / USER / "plans" / "preferences.json").exists()  # 선호 선택 기록은 만들지 않는다
    controller.close()


def test_picker_runs_the_song_word_activity_and_it_can_be_stopped_any_time(tmp_path, monkeypatch):
    from core.integration.adapters.song_word import SongWordRunner
    from core.integration.registry import ActivityRegistry
    from test_integration_song_word import FakePlayer, ON_TIME, make_pack_root

    def builder(store):
        registry = ActivityRegistry()
        full = build_registry(store=store)
        pack_root = make_pack_root(tmp_path)

        def factory(plan, services):
            player = FakePlayer(ON_TIME)
            runner = SongWordRunner(plan, services, store=store, pack_id="t_pack", pack_root=pack_root,
                                    window_kwargs={"grace_ms": 20, "audio_player": player})
            player.window = runner.widget()
            return runner

        registry.register(full.get("song_word").manifest, factory, full.get("song_word").report_adapter)
        return registry

    tts = FakeTTS()
    controller = DailyFlowController(tts, object(), registry_builder=builder, services=build_services(tts=tts, stt=object()),
                                     today=lambda: date(2026, 10, 8), test_mode=True, test_root=tmp_path / "test_mode")
    controller._on_login_succeeded(USER)
    assert list(controller.today_plan_screen.test_checkboxes) == ["song_word"]
    controller.today_plan_screen.test_checkboxes["song_word"].setChecked(True)
    controller.today_plan_screen.test_run_button.click()
    runner = controller._runner
    runner.widget().start_button.click()  # 재생 중
    controller.test_buttons["results"].click()  # 언제든 중단 가능
    QTest.qWait(50)
    _APP.processEvents()
    files = sorted((tmp_path / "test_mode" / "data").rglob("result.json"))
    assert len(files) == 1
    payload = json.loads(files[0].read_text(encoding="utf-8"))
    assert payload["activity_id"] == "song_word" and payload["test_mode"] is True and payload["status"] == "aborted"
    assert controller.stack.currentWidget() is controller.result_screen
    assert "(테스트·부분)" in controller.result_screen.cards[0][1]
    controller.close()


def test_activity_that_cannot_start_is_skipped_so_the_rest_can_still_be_tested(tmp_path):
    from core.integration.manifests import build_manifest

    def builder(store):
        registry = ActivityRegistry()
        registry.register(build_manifest("dictation"), lambda plan, services: (_ for _ in ()).throw(ValueError("stt missing")))
        registry.register(build_manifest("voice_response"), lambda plan, services: FakeRunner(plan, services))
        return registry

    FakeRunner.log = []
    tts = FakeTTS()
    controller = DailyFlowController(tts, None, registry_builder=builder, services=build_services(tts=tts), today=lambda: date(2026, 10, 8),
                                     test_mode=True, test_root=tmp_path / "tm")
    controller._on_login_succeeded(USER)
    controller.today_plan_screen.test_checkboxes["dictation"].setChecked(True)
    controller.today_plan_screen.test_checkboxes["voice_response"].setChecked(True)
    controller.today_plan_screen.test_run_button.click()
    assert controller._runner.plan.activity_id == "voice_response"  # 시작 못 하는 활동은 건너뛴다
    assert any("dictation could not start" in e for e in controller.errors)
    controller.close()
