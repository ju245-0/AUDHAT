from functools import lru_cache

from kiwipiepy import Kiwi

from activities.dictation.schema import PosRole

# 어절의 마지막 형태소 태그가 관형형(ETM) 또는 관형사(MM)이면 수식어, 그 외는 중심어로 본다.
# 예: 노란(VA+ETM)->modifier, 쓴(VV+ETM)->modifier, 헌(MM)->modifier,
#     모자를(NNG+JKO)->head, 아이가(NNG+JKS)->head, 뛰어간다(VV+EF)->head
_MODIFIER_TAGS = {"ETM", "MM"}


@lru_cache(maxsize=1)
def _kiwi() -> Kiwi:
    return Kiwi()


def estimate_pos_role(surface_form: str) -> PosRole:
    """어절(surface_form) 1개를 형태소 분석해 modifier/head 중 하나로 추정한다."""
    analyses = _kiwi().analyze(surface_form)
    if not analyses:
        return "head"

    tokens = analyses[0][0]
    if not tokens:
        return "head"

    last_tag = tokens[-1].tag
    return "modifier" if last_tag in _MODIFIER_TAGS else "head"
