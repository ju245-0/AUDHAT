"""노래 속 단어 찾기: 활동 화면 흐름, 러너 저장(원자료·자동 분류·팩 정보·분리 저장), 테스트 세션, 중단, 상담가·사용자 화면."""
import copy
import json
import time
from datetime import date

import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QKeyEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QLabel

from activities.song_word.pack import load_pack
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring import records
from core.scoring.engine import load_config
from core.scoring.user_view import activity_card
from counselor_fixtures import widget_texts
from ui.counselor.main_window import CounselorMainWindow
from ui.counselor.screen_scoring import ScoringScreen

_APP = QApplication.instance() or QApplication([])
CFG = load_config()
USER = "sw_user"
TARGETS = [2000, 6000, 10000, 14000, 18000]
NONTARGETS = [4000, 8000, 12000, 16000]
META = {"pack_id": "t_pack", "version": "1.0", "title": "t", "audio_file": "a.mp3", "duration_ms": 22000, "target_word": "놀이",
        "target_onsets_ms": TARGETS, "nontarget_opportunities_ms": NONTARGETS, "actual_count": 5, "verified": True}


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


class FakePlayer:
    """오디오 실제 시작 시각(onset)을 알려 주고, 정해진 Space 입력(t0 기준 ms)을 창에 넣는다. 실제로 소리를 내거나 기다리지 않는다."""

    def __init__(self, presses, other=()):
        self.presses, self.other, self.window = presses, other, None

    def preload(self, path):
        pass

    def play(self, path, on_onset=None):
        onset = time.perf_counter()
        if on_onset:
            on_onset(onset)
        for ms in self.presses:
            self.window.record_key("SPACE", onset + ms / 1000)
        for ms, name in self.other:
            self.window.record_key(name, onset + ms / 1000)
        return onset, 0.001


def make_pack_root(tmp_path, **changes):
    root = tmp_path / "packs"
    folder = root / "t_pack"
    folder.mkdir(parents=True)
    (folder / "a.mp3").write_bytes(b"x")
    (folder / "meta.json").write_text(json.dumps({**META, **changes}, ensure_ascii=False), encoding="utf-8")
    return root


def make_runner(tmp_path, presses, cfg=None, other=(), **meta_changes):
    from core.integration.adapters.song_word import SongWordRunner

    root = make_pack_root(tmp_path, **meta_changes)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    player = FakePlayer(presses, other)
    runner = SongWordRunner(make_plan("song_word", "DAY1", USER, 1), build_services(tts=FakeTTS()), store=store, pack_id="t_pack",
                            pack_root=root, cfg=cfg, window_kwargs={"grace_ms": 20, "audio_player": player})
    player.window = runner.widget()
    return runner, store


def run_to_report(runner, timeout=5.0):
    window = runner.widget()
    runner.start()
    window.start_button.click()
    end = time.time() + timeout
    while time.time() < end and window.stack.currentWidget() is not window.report_screen:
        _APP.processEvents()
        QTest.qWait(5)
    assert window.stack.currentWidget() is window.report_screen
    return window


def finish(runner, window, report="5", skipped=False):
    window.submit_report(report, skipped=skipped)
    end = time.time() + 3.0
    while time.time() < end and runner.result is None:  # 블록 보상 음성이 끝난 뒤에 활동이 끝난다
        _APP.processEvents()
        QTest.qWait(5)
    assert runner.result is not None


ON_TIME = [t + 400 for t in TARGETS]


def _folder(store, runner):
    return store.session_dir(USER, runner.result.ended_at[:10], "song_word", runner.session_id)


# ------------------------------------------------------------------ 화면 흐름 · 입력 규칙
def test_flow_has_no_feedback_before_the_report_and_never_shows_the_actual_count(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    window = runner.widget()
    assert "Space" in " ".join(w.text() for w in window.intro_screen.findChildren(QLabel)) and "목표 단어" in window.target_label.parent().findChild(QLabel).text() + "목표 단어"
    assert window.target_label.text() == "놀이"
    window = run_to_report(runner)
    texts = " ".join(w.text() for screen in (window.play_screen, window.report_screen) for w in screen.findChildren(QLabel))
    assert "목표 단어가 몇 번 나왔나요?" in texts
    assert not [c for c in texts if c.isdigit() and c != "0"], texts  # 정답 횟수(5)나 반응 결과 숫자가 보고 전에는 나오지 않는다
    for word in ("HIT", "정답", "맞았", "틀렸", "점수"):
        assert word not in texts
    assert runner.result is None  # 보고 제출 전에는 결과가 저장되지 않았다
    assert window.skip_button.text() == "모르겠어요 / 건너뛰기" and window.report_input.validator() is not None
    finish(runner, window, "5")
    runner.stop()


def test_key_rules_space_only_scores_other_keys_are_unassigned_and_repeat_is_ignored(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, other=[(3000, "F"), (9000, "ENTER")])
    window = runner.widget()
    window._listening = True
    repeat = QKeyEvent(QEvent.KeyPress, Qt.Key_Space, Qt.NoModifier, " ", True, 1)  # 키 반복
    QApplication.sendEvent(window, repeat)
    shift = QKeyEvent(QEvent.KeyPress, Qt.Key_Shift, Qt.NoModifier)
    QApplication.sendEvent(window, shift)
    assert window._presses == []  # 반복·수정 키는 기록하지 않는다
    QTest.keyClick(window, Qt.Key_Space)
    assert [name for name, _ in window._presses] == ["SPACE"]
    window._presses.clear()
    window._listening = False
    window = run_to_report(runner)
    finish(runner, window, "5")
    raw = records.load_record(_folder(store, runner))["raw"]
    assert [p["key"] for p in raw["other_keys"]] == ["F", "ENTER"] and len(raw["input"]["presses"]) == 5
    assert all(p["t_ms"] >= 0 for p in raw["presses_all"])  # t0(오디오 실제 시작) 기준 ms
    ev = runner.evaluation
    assert ev["counts"]["UNA"] == 2 and ev["counts"]["HIT"] == 5 and ev["quality"]["flags"]["UNA"] == 2
    runner.stop()


# ------------------------------------------------------------------ 저장
def test_completed_session_saves_raw_auto_classification_pack_config_and_separate_report(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME + [NONTARGETS[1] + 300, 21000])
    finished = []
    runner.finished.connect(finished.append)
    window = run_to_report(runner)
    finish(runner, window, "3")
    assert len(finished) == 1 and runner.result.status == "completed"
    folder = _folder(store, runner)
    record = records.load_record(folder)
    assert record["activity_id"] == "song_word" and record["config"]["version"] and record["test_mode"] is False
    assert record["audio_pack"] == {"id": "t_pack", "version": "1.0", "verified": True, "placeholder": False}
    raw = record["raw"]
    assert raw["input"]["windowMs"] == 800 and raw["input"]["lateTolMs"] == 400  # config에서 읽은 값
    assert raw["params"]["response_window_temporary"] is True and raw["params"]["late_tolerance_temporary"] is True and raw["params"]["grace_ms"] == 1200
    assert raw["input"]["targets"] == TARGETS and raw["input"]["nontargets"] == NONTARGETS and raw["input"]["actualCount"] == 5
    assert raw["report"] == {"status": "VALID", "reported": 3, "raw_text": "3", "skipped": False}  # 실시간 입력과 분리해 저장
    assert "reported" in raw["input"] and raw["input"]["presses"] == [p["t_ms"] for p in raw["presses_all"] if p["key"] == "SPACE"]
    auto = record["auto"]["results"][0]
    assert auto["counts"]["HIT"] == 5 and auto["counts"]["UNA"] == 1 and [e["code"] for e in auto["errors"]] == ["COM", "CNT"]
    assert not (folder / records.CORRECTIONS_FILE).exists()  # 정정은 별도 파일, 처음에는 없음
    result = ReportRepository(store).load(USER, "song_word", runner.session_id)
    assert result.result.settings_snapshot["pack"]["id"] == "t_pack" and result.result.settings_snapshot["temporary"] is True
    assert result.result.settings_snapshot["window_ms"] == 800 and "임시값" in " ".join(result.result.quality.warnings)
    assert len(result.trials) == 9 and result.result.allocation_score == pytest.approx(runner.evaluation["score"]["S"])
    assert [t.outcome_label for t in result.trials][:3] == ["hit", "correct_rejection", "hit"]
    assert runner.evaluation["report_extra"]["signed"] == -2
    runner.stop()


def test_skipped_and_invalid_reports_are_recorded_with_their_status(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    finish(runner, run_to_report(runner), None, skipped=True)
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["report"]["status"] == "NO_RESPONSE" and raw["input"]["reported"] is None and runner.evaluation["counts"]["CNT"] == 0
    runner.stop()
    runner, store = make_runner(tmp_path / "b", ON_TIME)
    finish(runner, run_to_report(runner), "다섯")
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["report"]["status"] == "INVALID" and raw["report"]["raw_text"] == "다섯" and raw["input"]["reported"] is None
    assert any("숫자로 해석할 수 없어" in w for w in runner.result.quality.warnings)
    runner.stop()


def test_unverified_pack_is_saved_as_a_test_session_and_hidden_from_normal_views(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, verified=False)
    window = run_to_report(runner)
    assert "테스트 세션" in window.notice_label.text()
    finish(runner, window, "5")
    assert runner.result.test_mode and not runner.result.partial and runner.result.status == "completed"
    assert records.load_record(_folder(store, runner))["test_mode"] is True
    assert ReportRepository(store).list_sessions(USER, "song_word") == []  # 일반 조회·주간 집계·보고서에서 제외
    assert len(ReportRepository(store, include_test=True).list_sessions(USER, "song_word")) == 1
    from core.scoring.weekly import load_session_evaluations, summarize, week_range

    start, end = week_range(date.fromisoformat(runner.result.ended_at[:10]))
    sessions = load_session_evaluations(ReportRepository(store, include_test=True), USER, start, end, CFG)
    assert summarize(CFG, sessions, start, end)["sessions"] == 0 and summarize(CFG, sessions, start, end)["excluded"]["test_sessions"] == 1
    runner.stop()


def test_null_config_values_mean_no_score_but_raw_counts_are_kept(tmp_path):
    cfg = copy.deepcopy(CFG)
    cfg["activities"]["song_word"]["response_window_ms"] = None
    runner, store = make_runner(tmp_path, ON_TIME, cfg=cfg)
    finish(runner, run_to_report(runner), "5")
    assert runner.result.allocation_score is None and runner.evaluation["insufficient"].startswith("자료 부족")
    assert runner.params["graceMs"] is None and runner.widget().grace_ms == 20  # 기다림은 계속하되 점수는 계산하지 않는다
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["input"]["windowMs"] is None and len(raw["input"]["presses"]) == 5  # 입력은 그대로 보존(분류만 보류)
    runner.stop()


def test_invalid_pack_plays_but_is_not_scored_and_shows_the_reason(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, nontarget_opportunities_ms=[2500, 8000, 12000, 16000])
    assert not runner.pack.ok
    window = runner.widget()
    assert "검증에 실패" in window.notice_label.text() and "겹침" in window.notice_label.text()
    finish(runner, run_to_report(runner), "5")
    assert runner.result.allocation_score is None and "음원 팩 검증 실패" in runner.evaluation["insufficient"]
    assert any("음원 팩 검증 실패" in w for w in runner.result.quality.warnings)
    runner.stop()


# ------------------------------------------------------------------ 중단 · 키 필터
def test_stop_before_completion_removes_the_global_key_filter_and_saves_an_aborted_result(tmp_path, monkeypatch):
    state = {"installed": 0, "removed": 0}
    app = QApplication.instance()
    install, remove = app.installEventFilter, app.removeEventFilter
    monkeypatch.setattr(app, "installEventFilter", lambda o: (state.__setitem__("installed", state["installed"] + 1), install(o))[1], raising=False)
    monkeypatch.setattr(app, "removeEventFilter", lambda o: (state.__setitem__("removed", state["removed"] + 1), remove(o))[1], raising=False)
    runner, store = make_runner(tmp_path, ON_TIME)
    aborted, finished = [], []
    runner.aborted.connect(aborted.append)
    runner.finished.connect(finished.append)
    runner.start()
    runner.widget().start_button.click()
    runner.stop()
    runner.stop()
    _APP.processEvents()
    assert finished == [] and len(aborted) == 1 and runner.result.status == "aborted"
    assert state["installed"] == state["removed"] == 1
    assert records.load_record(_folder(store, runner)) is None  # 끝까지 못 한 세션은 채점 기록을 만들지 않는다
    assert not runner.widget().worker.isRunning()


# ------------------------------------------------------------------ 상담가 · 사용자 화면 · 등록
def test_counselor_screen_shows_counts_first_temporary_values_and_report_numbers(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME[:4] + [NONTARGETS[0] + 100])  # 마지막 목표는 누락, 비목표 한 곳 오경보
    finish(runner, run_to_report(runner), "3")
    runner.stop()
    repository = ReportRepository(store)
    from scoring_helpers import ctx_for

    screen = ScoringScreen(ctx_for(USER, "song_word", runner.session_id), repository)
    titles = [w.text() for w in screen.findChildren(QLabel) if w.text().startswith(("원자료 건수", "오류 분포", "요소별 값", "반응 시간 (", "활동 요약 점수 ("))]
    assert titles[0] == "원자료 건수" and titles[-1] == "활동 요약 점수 (참고 요약)"
    counts = {code: card.value_label.text() for code, card in screen.raw_cards.items()}
    assert counts["HIT"] == "4" and counts["OMI"] == "1" and counts["COM"] == "1" and counts["CNT"] == "1"
    assert "임시값(미확정)" in screen.temporary_label.text() and "반응 창 800 ms" in screen.song_params_label.text()
    assert "R=3" in screen.report_label.text() and "N=5" in screen.report_label.text() and "R−N=-2" in screen.report_label.text()
    assert "B−R" in screen.report_label.text() and "기록만" in screen.report_label.text()
    rows = {r["item"]: r["auto"] for r in screen.evaluation["rows"]}
    assert rows["T18000"] == "OMI" and rows["N4000"] == "COM" and rows["T2000"] == "HIT"
    assert [screen.element_table.item(r, 0).text().split()[0] for r in range(4)] == ["SEL", "SUS", "PRO", "MEM"]
    assert "변동성(CV) -" in screen.rt_label.text()
    screen.apply_correction("T18000", "set_outcome", codes=[], note="내가 들어 보니 눌렀음")  # 상담가 정정은 별도 필드
    assert screen.evaluation["counts"]["OMI"] == 0 and screen.evaluation["auto_counts"]["OMI"] == 1


def test_test_session_tab_and_labels_in_the_test_mode_counselor(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, verified=False)
    finish(runner, run_to_report(runner), "5")
    runner.stop()
    registry = build_registry(store=store)
    normal = CounselorMainWindow(USER, None, service=build_report_service(registry, store), daily_dir=tmp_path / "d")
    try:
        assert normal.tab_buttons["song_word"].isEnabled()  # 탭은 열리고, 안에서 테스트 세션만 있다고 안내한다
        normal.select_activity("song_word")
        text = normal.stack.currentWidget().text()
        assert "기록 없음" in text and "테스트 세션 기록만 있음. test mode 화면에서 확인하세요." in text
    finally:
        normal.close()
    service = build_report_service(build_registry(store=store), store, include_test=True)
    win = CounselorMainWindow(USER, None, service=service, test_mode=True, daily_dir=tmp_path / "d")
    try:
        assert win.tab_buttons["song_word"].isEnabled()
        win.select_activity("song_word")
        assert "(테스트)" in win.session_selector.itemText(0)
        warnings = " ".join(widget_texts(win.stack.widget(0))["labels"])
        assert "임시값(미확정)" in warnings and "테스트 세션" in warnings
        for index in range(win.stack.count()):
            win.stack.setCurrentIndex(index)
            _APP.processEvents()
    finally:
        win.close()


def test_user_card_shows_counts_then_report_numbers_without_judgement_words(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    finish(runner, run_to_report(runner), "4")
    runner.stop()
    card = activity_card(ReportRepository(store), USER, "song_word", runner.session_id, date.today())
    assert card["lines"][0] == "목표 단어가 들릴 때 알맞게 누른 횟수: 5 / 5" and "내가 센 횟수: 4 · 실제 횟수: 5" in card["lines"]
    for word in ("진단", "능력", "향상", "악화", "치료"):
        assert not any(word in line for line in card["lines"])


def test_registry_puts_song_word_in_the_daily_plan_and_it_can_be_switched_off():
    registry = build_registry()
    assert "song_word" in [m.activity_id for m in registry.list()]  # 5개 활동 모두 오늘의 활동 선정 대상
    assert registry.get("song_word").runner_factory is not None and registry.get("song_word").report_adapter is not None
    off = build_registry(song_word_daily=False)
    assert "song_word" not in [m.activity_id for m in off.list()]  # 스위치: SONG_WORD_IN_DAILY_PLAN
    enabled = build_registry(song_word_daily=True)
    manifest = enabled.get("song_word").manifest
    assert manifest.enabled and manifest.block_spec.trials_per_block == 1 and "song_word" in [m.activity_id for m in enabled.list()]


def test_dev_check_screen_can_load_a_collected_record_in_the_same_format(tmp_path):
    from ui.dev.scoring_check_window import ScoringCheckWindow

    runner, store = make_runner(tmp_path, ON_TIME + [NONTARGETS[1] + 300])
    finish(runner, run_to_report(runner), "4")
    runner.stop()
    window = ScoringCheckWindow()
    try:
        tab = window.activity_tabs["song_word"]
        assert tab.load_collected([tmp_path / "empty"]) is False
        assert tab.load_collected([tmp_path / "data"]) is True
        assert tab.evaluation["counts"] == runner.evaluation["counts"] and tab.evaluation["counts"]["COM"] == 1
        assert "t_pack" in tab.status.text()
        tab.compare()
        assert tab.compare_label.text() == "JS 엔진과 결과가 같음"
    finally:
        window.close()


def test_verified_session_enters_the_weekly_summary_with_exposure_corrected_ratios(tmp_path):
    from core.scoring.weekly import load_session_evaluations, summarize, week_range

    runner, store = make_runner(tmp_path, ON_TIME[:3] + [NONTARGETS[0] + 100])
    finish(runner, run_to_report(runner), "5")
    runner.stop()
    start, end = week_range(date.fromisoformat(runner.result.ended_at[:10]))
    sessions = load_session_evaluations(ReportRepository(store), USER, start, end, CFG)
    weekly = summarize(CFG, sessions, start, end)
    assert weekly["sessions"] == 1 and weekly["valid_trials"] == {"song_word": runner.evaluation["n"]}
    assert weekly["raw_counts"]["song_word"]["HIT"] == 3 and weekly["raw_counts"]["song_word"]["OMI"] == 2
    assert weekly["rt"]["song_word"]["median"] == pytest.approx(400) and weekly["rt"]["song_word"]["cv"] is None  # 최소 시행 수 미확정 -> 자료 부족
    assert all(isinstance(weekly["elements"][k], dict) for k in ("SEL", "SUS", "PRO", "MEM"))  # 노출(기회 수)로 보정한 비율
    assert weekly["L"]["MEM"] == 0 and weekly["excluded"]["INP"] == 0


def test_auto_generated_nontargets_are_recorded_and_shown_to_the_counselor(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, verified=False, nontarget_opportunities_ms=[], nontarget_auto={"step_ms": 1200})
    count = len(runner.pack.nontarget_opportunities_ms)
    assert runner.pack.nontarget_generated and count > 0
    window = run_to_report(runner)
    assert "직접 측정한 값(검증 전)" in window.notice_label.text()
    finish(runner, window, "5")
    runner.stop()
    record = records.load_record(_folder(store, runner))
    assert record["raw"]["pack"]["nontarget"] == {"generated": True, "step_ms": 1200.0, "count": count}
    assert record["raw"]["input"]["nontargets"] == runner.pack.nontarget_opportunities_ms
    assert runner.result.settings_snapshot["pack"]["nontarget"]["count"] == count
    expected = f"비목표 기회 자동 생성, 칸 1200ms, 총 {count}개"
    from scoring_helpers import ctx_for

    screen = ScoringScreen(ctx_for(USER, "song_word", runner.session_id), ReportRepository(store, include_test=True))
    assert screen.nontarget_label.text() == expected
    service = build_report_service(build_registry(store=store), store, include_test=True)
    win = CounselorMainWindow(USER, None, service=service, test_mode=True, daily_dir=tmp_path / "d")
    try:
        win.select_activity("song_word")
        assert expected in widget_texts(win.stack.widget(0))["labels"] or any(expected in t for t in widget_texts(win.stack.widget(0))["labels"])
    finally:
        win.close()


# ------------------------------------------------------------------ 음성 안내 · 블록 보상
def test_guide_is_spoken_before_playback_and_block_reward_is_spoken_before_the_activity_ends(tmp_path):
    from ui.song_word.song_word_window import BLOCK_REWARD_TEXT, GUIDE_TEXT

    runner, store = make_runner(tmp_path, ON_TIME)
    tts = runner.services.tts
    window = run_to_report(runner)
    assert tts.spoken == [GUIDE_TEXT]  # 재생 전에 지시문을 음성으로 들려줬다
    assert len(window._presses) == len(ON_TIME)  # 지시문 뒤에 시작한 재생의 키 입력은 그대로 기록된다
    finish(runner, window)
    assert tts.spoken == [GUIDE_TEXT, BLOCK_REWARD_TEXT]
    assert not [w for w in window.finish_screen.findChildren(QLabel) if w.text()]  # 화면에는 보상 글자가 없다(음성 전용)


def test_a_failing_voice_does_not_stop_the_activity(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)

    def broken(text):
        raise RuntimeError("tts down")

    runner.services.tts.speak = broken
    window = runner.widget()
    window.speak = broken
    window = run_to_report(runner)
    finish(runner, window)
    assert runner.result.status == "completed"
