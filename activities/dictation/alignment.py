from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Literal, Optional

AlignmentOpType = Literal["equal", "omission", "insertion", "substitution"]


@dataclass
class AlignmentOp:
    op_type: AlignmentOpType
    orig_index: Optional[int]
    resp_index: Optional[int]


def align_words(original_words: list[str], response_words: list[str]) -> list[AlignmentOp]:
    """원문 단어 시퀀스와 STT 응답 단어 시퀀스를 정렬해 단어별 연산으로 변환한다.

    difflib.SequenceMatcher(편집거리 기반)로 공통 구간을 찾고, 어긋난 구간(replace)은
    길이가 다를 수 있으므로 앞에서부터 1:1로 짝지어 substitution으로, 남는 원문 단어는
    omission, 남는 응답 단어는 insertion으로 처리한다.
    """
    matcher = SequenceMatcher(None, original_words, response_words, autojunk=False)
    ops: list[AlignmentOp] = []

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for orig_index, resp_index in zip(range(i1, i2), range(j1, j2)):
                ops.append(AlignmentOp("equal", orig_index, resp_index))
        elif tag == "replace":
            orig_range = list(range(i1, i2))
            resp_range = list(range(j1, j2))
            paired = min(len(orig_range), len(resp_range))
            for k in range(paired):
                ops.append(AlignmentOp("substitution", orig_range[k], resp_range[k]))
            for orig_index in orig_range[paired:]:
                ops.append(AlignmentOp("omission", orig_index, None))
            for resp_index in resp_range[paired:]:
                ops.append(AlignmentOp("insertion", None, resp_index))
        elif tag == "delete":
            for orig_index in range(i1, i2):
                ops.append(AlignmentOp("omission", orig_index, None))
        elif tag == "insert":
            for resp_index in range(j1, j2):
                ops.append(AlignmentOp("insertion", None, resp_index))

    return ops
