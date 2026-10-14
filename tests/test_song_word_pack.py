"""노래 속 단어 찾기 음원 팩 로더·검증."""
import copy
import json

import pytest

from activities.song_word.pack import PackNotFound, available_pack_ids, default_pack_id, load_pack
from core.scoring.engine import load_config

CFG = load_config()
GOOD = {"pack_id": "t", "version": "1", "duration_ms": 20000, "target_word": "놀이", "target_onsets_ms": [2000, 8000, 14000],
        "nontarget_opportunities_ms": [5000, 11000, 17000], "actual_count": 3, "verified": True, "audio_file": None}


def _write(tmp_path, meta, name="t"):
    folder = tmp_path / name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return tmp_path


def test_repository_dev_packs_load_and_are_marked_unverified():
    assert set(available_pack_ids()) >= {"dev_rabbit_play", "dev_placeholder"}
    rabbit = load_pack("dev_rabbit_play", CFG)
    assert rabbit.ok, rabbit.errors
    assert rabbit.audio_path is not None and rabbit.audio_path.name == "dev_rabbit_play.mp3" and rabbit.audio_path.is_file()
    assert rabbit.verified is False and rabbit.is_test_pack and rabbit.target_word == "토끼" and rabbit.version == "1"
    assert rabbit.target_onsets_ms == [8491, 21741, 22964, 26115, 34849] and rabbit.duration_ms == 41387 and rabbit.actual_count == 5
    assert "놀이" not in json.dumps(rabbit.meta, ensure_ascii=False)
    placeholder = load_pack("dev_placeholder", CFG)
    assert placeholder.ok and placeholder.audio_path is None and placeholder.placeholder and placeholder.is_test_pack
    assert default_pack_id() == "dev_rabbit_play"


def test_valid_pack_passes_with_identity(tmp_path):
    pack = load_pack("t", CFG, _write(tmp_path, GOOD))
    assert pack.ok and pack.warnings == [] and pack.verified and not pack.is_test_pack
    assert pack.identity() == {"id": "t", "version": "1", "verified": True, "placeholder": False}


@pytest.mark.parametrize("change,fragment", [
    ({"target_onsets_ms": [2000, -5, 14000]}, "0 이상"),
    ({"target_onsets_ms": [2000, 8000, 99999]}, "duration_ms"),
    ({"target_onsets_ms": [8000, 2000, 14000]}, "오름차순"),
    ({"nontarget_opportunities_ms": [5000, 5000]}, "오름차순"),
    ({"nontarget_opportunities_ms": [2500, 11000, 17000]}, "겹침"),          # 목표 2000 + 800 + 400 = 3200 안
    ({"nontarget_opportunities_ms": [1500, 11000, 17000]}, "겹침"),          # 비목표 창(1500~2300)이 목표 시각을 덮음
    ({"target_onsets_ms": [2000, 2500, 14000]}, "겹침"),                      # 목표끼리 창 폭(800)보다 가까움
    ({"target_onsets_ms": []}, "하나도 없음"),
    ({"actual_count": -1}, "정수"),
    ({"verified": "yes"}, "true/false"),
    ({"duration_ms": 0}, "0보다"),
    ({"audio_file": "missing.mp3"}, "음원 파일"),
    ({"audio_file": "../../../README.md"}, "음원 파일"),  # 팩 폴더 밖 경로는 읽지 않는다
])
def test_invalid_packs_report_a_reason_and_must_not_be_scored(tmp_path, change, fragment):
    pack = load_pack("t", CFG, _write(tmp_path, {**GOOD, **change}))
    assert not pack.ok and any(fragment in e for e in pack.errors), pack.errors


def test_missing_required_field_and_missing_pack(tmp_path):
    meta = copy.deepcopy(GOOD)
    del meta["target_word"]
    pack = load_pack("t", CFG, _write(tmp_path, meta))
    assert not pack.ok and "meta.json에 'target_word'가 없음" in pack.errors
    with pytest.raises(PackNotFound):
        load_pack("nope", CFG, tmp_path)


def test_count_mismatch_is_a_warning_and_null_config_skips_the_overlap_check(tmp_path):
    assert load_pack("t", CFG, _write(tmp_path, {**GOOD, "actual_count": 4})).warnings == ["actual_count(4)가 target_onsets_ms 길이(3)와 다름"]
    null_cfg = copy.deepcopy(CFG)
    null_cfg["activities"]["song_word"]["response_window_ms"] = None
    overlapping = {**GOOD, "nontarget_opportunities_ms": [2100, 11000, 17000]}
    pack = load_pack("t", null_cfg, _write(tmp_path, overlapping))
    assert pack.ok and any("겹침 검사를 건너뜀" in w for w in pack.warnings)  # 점수는 config 쪽에서 "자료 부족"으로 처리된다


# ------------------------------------------------------------------ 비목표 기회 자동 생성 (nontarget_auto)
AUTO = {**GOOD, "nontarget_opportunities_ms": [], "nontarget_auto": {"step_ms": 1200}, "duration_ms": 10000, "target_onsets_ms": [3000, 7000],
        "actual_count": 2}
WINDOW, TOL = 800, 400  # config 값(여기서는 비교 기준으로만 읽는다)


def _auto_pack(tmp_path, cfg=CFG, **changes):
    return load_pack("t", cfg, _write(tmp_path, {**AUTO, **changes}))


def test_generated_opportunities_never_overlap_target_windows_and_pass_the_normal_validation(tmp_path):
    act = CFG["activities"]["song_word"]
    window, tol = act["response_window_ms"], act["late_hit"]["tolerance_ms"]
    pack = _auto_pack(tmp_path)
    assert pack.ok, pack.errors  # 기존 로더 검증(범위·정렬·겹침)을 그대로 통과
    assert pack.nontarget_generated and pack.nontarget_step_ms == 1200
    for n in pack.nontarget_opportunities_ms:
        for t in pack.target_onsets_ms:
            assert not (t <= n < t + window + tol), (n, t)          # 요청한 기준: [t, t + 창 + 늦은 구간)
            assert not (t - window <= n <= t + window + tol), (n, t)  # 검증 기준(비목표 반응 창이 목표 시각을 덮지 않음)
    assert pack.nontarget_opportunities_ms == [0, 1200, 4800, 6000, 8400, 9600]  # 0부터 1200 간격에서 목표 창과 겹치는 칸을 뺀 것(2400·3600은 3000의 창, 6600·7200·7800은 7000의 창)
    assert pack.nontarget_info() == {"generated": True, "step_ms": 1200.0, "count": 6}


def test_generated_opportunities_do_not_exceed_the_audio_length(tmp_path):
    for duration in (10000, 9599, 9600, 4321):
        pack = _auto_pack(tmp_path, duration_ms=duration, target_onsets_ms=[3000], actual_count=1)
        assert pack.ok, pack.errors
        assert pack.nontarget_opportunities_ms and max(pack.nontarget_opportunities_ms) <= duration
    short = _auto_pack(tmp_path, duration_ms=3100, target_onsets_ms=[3000], actual_count=1)
    assert all(n <= 3100 for n in short.nontarget_opportunities_ms)


def test_direct_values_win_and_automatic_generation_is_skipped(tmp_path):
    pack = _auto_pack(tmp_path, nontarget_opportunities_ms=[5000, 9000])
    assert pack.ok and pack.nontarget_opportunities_ms == [5000, 9000]
    assert not pack.nontarget_generated and pack.nontarget_step_ms is None and pack.nontarget_info()["generated"] is False


def test_default_step_is_window_plus_tolerance_from_config_and_other_steps_are_honored(tmp_path):
    meta = {k: v for k, v in AUTO.items() if k != "nontarget_auto"}
    default = load_pack("t", CFG, _write(tmp_path, {**meta, "nontarget_auto": {}}))
    assert default.nontarget_step_ms == WINDOW + TOL
    changed = copy.deepcopy(CFG)
    changed["activities"]["song_word"]["late_hit"]["tolerance_ms"] = 700  # 값은 config에서만 바꾼다
    assert load_pack("t", changed, _write(tmp_path / "b", {**meta, "nontarget_auto": {}})).nontarget_step_ms == 1500
    assert _auto_pack(tmp_path / "c", nontarget_auto={"step_ms": 1000}).nontarget_step_ms == 1000
    assert not _auto_pack(tmp_path / "d", nontarget_auto={"step_ms": 0}).ok  # 잘못된 칸은 검증 실패
    small = _auto_pack(tmp_path / "e", nontarget_auto={"step_ms": 500})
    assert not small.ok and any("겹침" in e for e in small.errors)  # 칸이 반응 창보다 작으면 기존 겹침 검사가 막는다


def test_changing_target_times_changes_the_generated_opportunities(tmp_path):
    a = _auto_pack(tmp_path / "a", target_onsets_ms=[3000, 7000])
    b = _auto_pack(tmp_path / "b", target_onsets_ms=[3500, 7000])
    assert a.nontarget_opportunities_ms != b.nontarget_opportunities_ms
    assert 2400 not in a.nontarget_opportunities_ms and 2400 in b.nontarget_opportunities_ms  # 목표가 3000 -> 3500으로 옮겨지면 2400이 풀린다


def test_null_config_cannot_generate_and_does_not_crash(tmp_path):
    null_cfg = copy.deepcopy(CFG)
    null_cfg["activities"]["song_word"]["response_window_ms"] = None
    pack = _auto_pack(tmp_path, cfg=null_cfg)
    assert not pack.nontarget_generated and pack.nontarget_opportunities_ms == [] and any("자동 생성하지 못함" in w for w in pack.warnings)


def test_com_is_classified_on_an_automatically_generated_opportunity(tmp_path):
    from core.scoring.engine import song_word_params
    from core.scoring.raw import song_raw
    from core.scoring.session import build_record, evaluate

    pack = _auto_pack(tmp_path)
    opportunity = pack.nontarget_opportunities_ms[3]  # 6000
    presses = [{"t_ms": t + 400, "key": "SPACE"} for t in pack.target_onsets_ms] + [{"t_ms": opportunity + 300, "key": "SPACE"}]
    raw = song_raw(pack, song_word_params(CFG), presses, {"status": "NO_RESPONSE", "reported": None})
    assert raw["pack"]["nontarget"] == {"generated": True, "step_ms": 1200.0, "count": 6}  # 기록(scoring.json)에 자동 생성 사실이 남는다
    ev = evaluate(CFG, build_record("song_word", raw, session_id="S", user_id="u", day_session_id="D", cfg=CFG))
    assert ev["counts"]["COM"] == 1 and ev["counts"]["HIT"] == 2 and ev["d"]["n_nt"] == 6
    assert next(r for r in ev["rows"] if r["item"] == "N6000")["auto"] == "COM"
    assert ev["song"]["pack"]["nontarget"]["generated"] is True
