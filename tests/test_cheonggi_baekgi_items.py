import pytest

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import (
    assemble_session,
    enumerate_pool,
    is_valid_item,
    parse_dsl,
    stratified_subset,
    tts_sentence,
    validate_item,
)


@pytest.mark.parametrize(
    "dsl, events, keys",
    [("F1,J2", "F␣JJ", "FJJ"), ("~F1,J2", "␣JJ", "JJ"), ("J2,~F1", "JJ␣", "JJ"), ("~F1,~J2,F2", "␣␣FF", "FF")],
)
def test_derived_fields_match_spec_examples(dsl, events, keys):
    item = parse_dsl(dsl)

    assert (item.target_events, item.target_keys) == (events, keys)
    assert item.num_keypresses == len(keys)
    assert item.sequence_length == len(events)


def test_derived_counts_and_condition():
    item = parse_dsl("~F1,~J2,F2")

    assert (item.num_actions, item.num_negations, item.num_positive_actions) == (3, 2, 1)
    assert item.condition == "negation" and item.num_unique_keys == 1
    assert parse_dsl("F1,J2").condition == "positive" and parse_dsl("F1,J2").num_unique_keys == 2


@pytest.mark.parametrize("dsl", ["F0,J1", "F4,J1", "K1,J1", "F1;J1", "F", "~~F1,J1", ""])
def test_malformed_dsl_is_rejected(dsl):
    with pytest.raises(ValueError):
        parse_dsl(dsl)


@pytest.mark.parametrize("dsl", ["~F1,~J2", "~F1,~J1,~F2", "F1", "F1,J1,F1,J1"])
def test_constraint_violations_are_rejected(dsl):
    item_ok = True
    try:
        item = parse_dsl(dsl)
        item_ok = is_valid_item(item)
    except ValueError:
        item_ok = False
    assert not item_ok
    with pytest.raises(ValueError):
        validate_item(dsl)


def test_negated_key_may_equal_a_positive_instruction_key():
    assert is_valid_item(parse_dsl("~F1,F2"))


def test_full_pool_has_1618_unique_valid_items_without_practice():
    pool = enumerate_pool()

    assert len(pool) == 1618
    assert len({item.dsl for item in pool}) == 1618
    assert all(is_valid_item(item) for item in pool)
    assert not {"F1,J2", "~F1,J2"} & {item.dsl for item in pool}
    assert len(enumerate_pool(include_practice=True)) == 1620


def test_tts_sentences_follow_spec_wording():
    assert tts_sentence(parse_dsl("F1,J2")) == "에프를 한 번 누르고, 제이를 두 번 누르세요."
    assert tts_sentence(parse_dsl("~F1,J2")) == "에프를 한 번 누르지 말고, 제이를 두 번 누르세요."
    assert tts_sentence(parse_dsl("F2,J1,~F3")) == "에프를 두 번 누르고, 제이를 한 번 누르고, 에프를 세 번 누르지 마세요."


def _check_plan(plan, pool_dsls):
    practice = [t for t in plan if t.is_practice]
    main = [t for t in plan if not t.is_practice]
    assert [t.item.dsl for t in practice] == ["F1,J2", "~F1,J2"]
    assert all(t.blockindex == 0 for t in practice)
    blocks = [[t for t in main if t.blockindex == b] for b in range(1, config.BLOCKS + 1)]
    assert [len(b) for b in blocks] == [config.TRIALS_PER_BLOCK] * config.BLOCKS
    dsls = [t.item.dsl for t in main]
    assert len(set(dsls)) == len(dsls)  # 세션 안 중복 없음
    assert set(dsls) <= set(pool_dsls)

    for block in blocks:
        items = [t.item for t in block]
        positive = [i for i in items if i.condition == "positive"]
        assert sorted((i.num_actions, i.num_negations) for i in items) == sorted(
            (a, n) for _c, a, n, count in config.BLOCK_COMPOSITION for _ in range(count)
        )
        assert len(positive) == sum(c for cond, _a, _n, c in config.BLOCK_COMPOSITION if cond == "positive")
    # 구조가 연속되지 않는다(연습 마지막 -> 본 첫 trial 포함)
    chain = [t.item.structure for t in plan]
    assert all(a != b for a, b in zip(chain, chain[1:]))

    # 부정 지시 위치 분포: 블록 간 차이 최대 1
    for position in range(3):
        counts = [
            sum(1 for t in block if t.item.structure.split("-")[position:position + 1] == ["N"]) for block in blocks
        ]
        assert max(counts) - min(counts) <= config.NEG_POSITION_MAX_DIFF
    # F/J, 횟수 분포: 블록 간 최대 차이 2
    diffs = [
        sum(1 if ins.key == "F" else -1 for t in block for ins in t.item.instructions) for block in blocks
    ]
    assert max(diffs) - min(diffs) <= config.BALANCE_MAX_DIFF
    for count in config.REPEAT_COUNTS:
        per_block = [sum(1 for t in block for ins in t.item.instructions if ins.count == count) for block in blocks]
        assert max(per_block) - min(per_block) <= config.BALANCE_MAX_DIFF


@pytest.mark.parametrize("seed", list(range(25)))
def test_assembled_sessions_satisfy_all_constraints_on_full_pool(seed):
    pool = enumerate_pool()
    plan = assemble_session(seed, pool)

    _check_plan(plan, [i.dsl for i in pool])


@pytest.mark.parametrize("seed", [1, 2, 3, 99])
def test_assembly_works_on_150_item_stratified_subset(seed):
    subset = stratified_subset(150, seed=5)
    assert len(subset) == 150
    plan = assemble_session(seed, subset)

    _check_plan(plan, [i.dsl for i in subset])


def test_same_seed_same_result_and_different_seed_differs():
    pool = enumerate_pool()

    assert [t.item.dsl for t in assemble_session(7, pool)] == [t.item.dsl for t in assemble_session(7, pool)]
    assert [t.item.dsl for t in assemble_session(7, pool)] != [t.item.dsl for t in assemble_session(8, pool)]


def test_stratified_subset_is_balanced_across_structures_and_deterministic():
    first = stratified_subset(150, seed=3)
    assert [i.dsl for i in first] == [i.dsl for i in stratified_subset(150, seed=3)]
    structures = {}
    for item in first:
        structures[item.structure] = structures.get(item.structure, 0) + 1
    assert len(structures) == 10 and set(structures.values()) == {15}


def test_assembly_fails_clearly_when_pool_is_too_small():
    with pytest.raises(ValueError):
        assemble_session(1, stratified_subset(10, seed=1))
