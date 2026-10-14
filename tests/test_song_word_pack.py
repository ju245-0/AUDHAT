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
    assert rabbit.verified is False and rabbit.is_test_pack and rabbit.target_word == "놀이"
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
