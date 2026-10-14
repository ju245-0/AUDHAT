"""노래 속 단어 찾기: 목표 5개 · 비목표 기회 4개 가정의 시나리오를 엔진 입력 -> 자동 분류 -> 점수까지 확인하고, 파이썬과 JS 엔진 결과가 같은지 본다."""
import copy
from types import SimpleNamespace

import pytest

from activities.song_word.report import INVALID, NO_RESPONSE, VALID, parse_report
from core.scoring.engine import load_config, song_word_params
from core.scoring.js_engine import compare_classifier, js_engine
from core.scoring.raw import song_raw
from core.scoring.session import build_record, evaluate

CFG = load_config()
PARAMS = song_word_params(CFG)
TARGETS = [2000, 6000, 10000, 14000, 18000]
NONTARGETS = [4000, 8000, 12000, 16000]
PACK = SimpleNamespace(duration_ms=22000, target_onsets_ms=TARGETS, nontarget_opportunities_ms=NONTARGETS, actual_count=5, target_word="놀이",
                       errors=[], identity=lambda: {"id": "t", "version": "1", "verified": True, "placeholder": False}, placeholder=False)
ON_TIME = [t + 400 for t in TARGETS]  # 정상 구간(800ms) 안


def _raw(presses, report="skip", pack=PACK, params=PARAMS, other=()):
    """presses: Space 입력 시각(ms) 목록. report: None/"skip"=건너뜀, 숫자 문자열 등."""
    parsed = parse_report(None if report in ("skip", None) else report, skipped=report == "skip")
    entries = [{"t_ms": t, "key": "SPACE"} for t in presses] + [{"t_ms": t, "key": k} for t, k in other]
    return song_raw(pack, params, entries, parsed.to_dict())


def _eval(raw, cfg=CFG, corrections=None):
    record = build_record("song_word", raw, session_id="S", user_id="u", day_session_id="D", cfg=cfg)
    return evaluate(cfg, record, corrections)


def _counts(ev):
    return {k: ev["counts"][k] for k in ("HIT", "LAT", "OMI", "COM", "CNT", "UNA", "INP")}


def test_config_values_are_read_from_config_and_marked_temporary():
    assert PARAMS == {"windowMs": 800, "lateTolMs": 400, "graceMs": 1200, "response_window_temporary": True, "late_tolerance_temporary": True}


def test_all_targets_on_time_gives_five_hits():
    ev = _eval(_raw(ON_TIME, "5"))
    assert _counts(ev) == {"HIT": 5, "LAT": 0, "OMI": 0, "COM": 0, "CNT": 0, "UNA": 0, "INP": 0}
    assert [r["auto"] for r in ev["rows"]] == ["HIT", "정상 거부", "HIT", "정상 거부", "HIT", "정상 거부", "HIT", "정상 거부", "HIT"]
    # 오류가 없으면 점수는 반응 속도 부담만 반영: 100 x (1 - 0.2 x (400-150)/(1500-150))
    assert ev["score"]["S"] == pytest.approx(100 * (1 - 0.2 * (400 - 150) / (1500 - 150)), abs=0.06)
    assert ev["rt"]["median"] == 400 and ev["song"]["temporary"] is True


def test_one_late_response_inside_tolerance_is_lat_and_the_rest_hit():
    presses = list(ON_TIME)
    presses[2] = TARGETS[2] + 1000  # 800 < 1000 <= 800 + 400
    ev = _eval(_raw(presses, "5"))
    assert _counts(ev) == {"HIT": 4, "LAT": 1, "OMI": 0, "COM": 0, "CNT": 0, "UNA": 0, "INP": 0}
    assert ev["error_distribution"] == {"LAT": 1}
    assert ev["rt"]["n"] == 5  # LAT도 반응시간 분석에 들어간다(HIT 아님, 속도 페널티 유형)


def test_no_input_on_one_target_is_omission():
    ev = _eval(_raw([p for i, p in enumerate(ON_TIME) if i != 1], "5"))
    assert _counts(ev) == {"HIT": 4, "LAT": 0, "OMI": 1, "COM": 0, "CNT": 0, "UNA": 0, "INP": 0}


def test_space_on_a_nontarget_opportunity_is_com():
    ev = _eval(_raw(ON_TIME + [NONTARGETS[1] + 300], "5"))
    assert _counts(ev) == {"HIT": 5, "LAT": 0, "OMI": 0, "COM": 1, "CNT": 0, "UNA": 0, "INP": 0}
    assert next(r for r in ev["rows"] if r["item"] == "N8000")["auto"] == "COM"


def test_space_outside_every_window_is_una_and_does_not_change_the_score():
    baseline = _eval(_raw(ON_TIME, "5"))
    ev = _eval(_raw(ON_TIME + [21000], "5"))
    assert ev["counts"]["UNA"] == 1 and ev["quality"]["flags"]["UNA"] == 1
    assert ev["score"]["S"] == baseline["score"]["S"] and ev["error_distribution"] == baseline["error_distribution"]


def test_other_keys_are_unassigned_input_quality_flags_only():
    ev = _eval(_raw(ON_TIME, "5", other=[(3000, "F"), (9000, "ENTER")]))
    assert ev["counts"]["UNA"] == 2 and ev["quality"]["flags"]["UNA"] == 2
    assert ev["score"]["S"] == _eval(_raw(ON_TIME, "5"))["score"]["S"]


def test_report_equal_to_actual_count_has_no_count_error():
    ev = _eval(_raw(ON_TIME, "5"))
    assert ev["report_extra"]["size"] == 0 and ev["report_extra"]["signed"] == 0 and ev["counts"]["CNT"] == 0


def test_report_of_three_for_five_is_cnt_size_point_four():
    ev = _eval(_raw(ON_TIME, "3"))
    report = ev["report_extra"]
    assert report["R"] == 3 and report["N"] == 5 and report["signed"] == -2 and report["size"] == pytest.approx(0.4)
    assert report["press_minus_report"] == 2 and report["abs_press_minus_report"] == 2  # B - R: 기록만
    cnt = [e for e in ev["errors"] if e["code"] == "CNT"]
    assert len(cnt) == 1 and cnt[0]["c"] == pytest.approx(0.4) and report["status"] == "실제보다 적게 보고"
    assert ev["score"]["S"] < _eval(_raw(ON_TIME, "5"))["score"]["S"]  # 보고 오차가 점수에 반영
    assert ev["elements"]["L"]["MEM"] > 0  # CNT는 기억(MEM) 쪽 가중치가 크다


def test_missing_or_invalid_report_drops_the_report_side_from_the_score():
    with_report = _eval(_raw(ON_TIME, "5"))
    for report, status in (("skip", NO_RESPONSE), (None, NO_RESPONSE), ("다섯", INVALID), ("-1", INVALID), ("2.5", INVALID)):
        ev = _eval(_raw(ON_TIME, report))
        assert ev["report_extra"]["R"] is None and "보고 없음" in ev["report_extra"]["status"], report
        assert ev["counts"]["CNT"] == 0 and ev["score"]["S"] is not None
        assert parse_report(None if report == "skip" else report, skipped=report == "skip").status == status
    # 보고 쪽을 빼고 나머지 가중치를 다시 나눈다: 오류 없이 반응만 한 경우 점수는 같다
    assert _eval(_raw(ON_TIME, "skip"))["score"]["S"] == pytest.approx(with_report["score"]["S"], abs=0.1)
    invalid = _eval(_raw(ON_TIME, "다섯"))
    assert any("숫자로 해석할 수 없어" in n for n in invalid["quality"]["notes"])


def test_report_parsing():
    assert parse_report("5").status == VALID and parse_report(" 12 ").value == 12 and parse_report("0").value == 0
    assert parse_report("").status == NO_RESPONSE and parse_report(None).status == NO_RESPONSE and parse_report("3", skipped=True).status == NO_RESPONSE
    assert parse_report("3", skipped=True).engine_value is None and parse_report("7").engine_value == 7
    assert parse_report("x").status == INVALID and parse_report("１２").status == INVALID


def test_null_window_or_tolerance_means_no_score_insufficient_data():
    for key in ("window", "tolerance"):
        cfg = copy.deepcopy(CFG)
        if key == "window":
            cfg["activities"]["song_word"]["response_window_ms"] = None
        else:
            cfg["activities"]["song_word"]["late_hit"]["tolerance_ms"] = None
        ev = _eval(_raw(ON_TIME, "5"), cfg)
        assert ev["score"] is None and ev["insufficient"].startswith("자료 부족")
        assert song_word_params(cfg)["graceMs"] is None
        assert ev["counts"]["HIT"] == 5  # 원자료 건수는 그대로 보인다


def test_invalid_pack_is_not_scored_and_shows_the_reason():
    bad = SimpleNamespace(**{**PACK.__dict__, "errors": ["목표 2000 ms의 반응 창과 비목표 기회 2500 ms가 겹침"]})
    ev = _eval(_raw(ON_TIME, "5", pack=bad))
    assert ev["score"] is None and "음원 팩 검증 실패" in ev["insufficient"] and "겹침" in ev["insufficient"]


def test_duplicate_press_within_one_ms_is_inp():
    ev = _eval(_raw(ON_TIME + [ON_TIME[0] + 0.5], "5"))
    assert ev["counts"]["INP"] == 1 and ev["quality"]["flags"]["INP"] == 1 and ev["counts"]["HIT"] == 5


def test_counselor_correction_replaces_one_opportunity_and_keeps_the_original():
    raw = _raw([p for i, p in enumerate(ON_TIME) if i != 1], "5")
    corrected = _eval(raw, corrections=[{"kind": "set_outcome", "item": "T6000", "codes": []}])
    assert corrected["counts"]["OMI"] == 0 and corrected["auto_counts"]["OMI"] == 1


SCENARIOS = {
    "all_hit": (ON_TIME, "5"), "late": ([*ON_TIME[:2], TARGETS[2] + 1000, *ON_TIME[3:]], "5"), "omission": (ON_TIME[:1] + ON_TIME[2:], "5"),
    "com": (ON_TIME + [NONTARGETS[1] + 300], "5"), "una": (ON_TIME + [21000], "5"), "report3": (ON_TIME, "3"), "no_report": (ON_TIME, "skip"),
    "mixed": ([ON_TIME[0], TARGETS[1] + 1100, 4100, 15000, 19500, 21500], "7"),
}


@pytest.mark.parametrize("name", list(SCENARIOS))
def test_python_classifier_and_score_match_the_js_engine(name):
    presses, report = SCENARIOS[name]
    raw = _raw(presses, report)
    assert compare_classifier(CFG, "song_word", raw) == []
    ev = _eval(raw)
    js = js_engine().with_cfg("scoreActivity", "song_word", ev["d"])
    assert ev["score"]["S"] == pytest.approx(js["S"], abs=0.051) and ev["score"]["B"] == pytest.approx(js["B"], abs=0.0006)
