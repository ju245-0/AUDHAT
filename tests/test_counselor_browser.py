"""상담가 모드: 전체 계정 ID 목록 -> 세션 목록(날짜순, 중단 표시) -> 세션 한 화면(활동별 기록, 흥미도, 오늘의 활동 평가)."""
from PyQt5.QtWidgets import QApplication, QLabel

from core.store import FlowSessionRepository
from core.store.accounts import AccountRepository
from core.store.catalog import SessionCatalog
from ui.counselor.account_browser import AccountBrowser, interest_text

_APP = QApplication.instance() or QApplication([])
PLAN = [
    {"activity_id": "dictation", "display_name": "받아 말하기", "planned_blocks": 1, "planned_items": 2},
    {"activity_id": "cheonggi_baekgi", "display_name": "청기백기", "planned_blocks": 1, "planned_items": 1},
]


def _build(tmp_path):
    accounts = AccountRepository(tmp_path)
    for user in ("kid_a", "kid_b", "kid_c"):
        accounts.create(user)
    repo = FlowSessionRepository(tmp_path)
    times = iter(f"2026-10-0{n}T09:00:00" for n in range(1, 9) for _ in range(40))
    repo._now = lambda: next(times)
    repo.create_session("kid_a", "S_DONE", PLAN)
    repo.begin_activity("kid_a", "S_DONE", "dictation")
    repo.append_item("kid_a", "S_DONE", "dictation", {"block": 1, "stimulus": "문장1", "response": "문장1", "rt_ms": 701.0, "outcome": "correct", "tags": ["재시작"]})
    repo.append_item("kid_a", "S_DONE", "dictation", {"block": 1, "value": "skip"})
    repo.set_interest("kid_a", "S_DONE", "dictation", 4)
    repo.set_daily_evaluation("kid_a", "S_DONE", "오늘 평가")
    repo.finish_session("kid_a", "S_DONE")
    repo.create_session("kid_a", "S_STOP", PLAN)
    repo.begin_activity("kid_a", "S_STOP", "dictation")
    repo.append_item("kid_a", "S_STOP", "dictation", {"block": 1, "stimulus": "문장1", "response": "문장1"})
    repo.mark_interrupted("kid_a", "S_STOP")
    return SessionCatalog(tmp_path, None)


def test_all_account_ids_are_listed_even_without_sessions(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    assert [browser.id_list.item(i).text() for i in range(browser.id_list.count())] == ["kid_a", "kid_b", "kid_c"]
    browser.close()


def test_selecting_an_id_lists_sessions_by_date_and_marks_the_interrupted_one(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    labels = [browser.session_list.item(i).text() for i in range(browser.session_list.count())]
    assert len(labels) == 2 and "[완료]" in labels[0] and "[중단]" in labels[1]  # 날짜순, 중단은 "중단"
    browser.id_list.setCurrentRow(1)
    assert browser.session_list.item(0).text() == "(세션 없음)"
    browser.close()


def test_selecting_a_session_shows_activity_records_interest_and_daily_evaluation_on_one_screen(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    browser.session_list.setCurrentRow(0)
    detail = browser.detail
    assert len(detail.tables) == 2 and len(detail.interest_labels) == 2  # 활동 기록 표 + 활동별 흥미도
    table = detail.tables[0]
    assert table.item(0, 2).text() == "문장1" and table.item(0, 4).text() == "701" and table.item(0, 7).text() == "재시작"
    assert table.item(1, 6).text() == "skip"
    assert detail.interest_labels[0].text() == "흥미도 평가: 4 / 5 (재미있음)"
    assert detail.evaluation_label.text() == "오늘의 활동 평가: 오늘 평가"
    browser.close()


def test_interrupted_session_shows_no_record_marks_everywhere(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    browser.session_list.setCurrentRow(1)
    detail = browser.detail
    assert [label.text() for label in detail.interest_labels] == ["흥미도 평가: no record_중단"] * 2
    assert detail.evaluation_label.text() == "오늘의 활동 평가: no record_중단"
    first = detail.tables[0]
    assert first.item(1, 6).text() == "no record_중단"  # 남은 문항
    assert detail.tables[1].item(0, 6).text() == "no record_중단"  # 남은 활동의 문항
    texts = [w.text() for w in detail.findChildren(QLabel)]
    assert any("청기백기" in t and "no record_중단" in t for t in texts)  # 시작도 못 한 남은 활동
    assert "[중단]" in browser.session_list.item(1).text()
    browser.close()


def test_interest_text_handles_scores_marks_and_legacy_mood():
    assert interest_text({"interest": 1}) == "1 / 5 (매우 재미없음)"
    assert interest_text({"interest": "no record_중단"}) == "no record_중단"
    assert interest_text({"interest": None, "legacy_mood": {"rating": "tired", "label": "조금 힘듦"}}) == "기분 평가(이전 기록): 조금 힘듦"
    assert interest_text({"interest": None}) == "-"
