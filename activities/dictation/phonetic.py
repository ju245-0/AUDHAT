HANGUL_BASE = 0xAC00
HANGUL_LAST = 0xD7A3

CHOSUNG = list("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ")
JUNGSUNG = list("ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ")
JONGSUNG = [""] + list("ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")

# 자모 편집거리 임계값: 전체 자모 길이(두 단어 중 긴 쪽) 대비 비율. 이 비율 이하면 발음 유사로 간주.
# 예: "아이가"->"아이" (조사 탈락, 자모 거리 2/6=33%)도 발음 유사로 잡히도록 30%보다 여유를 뒀다.
PHONETIC_SIMILARITY_THRESHOLD_RATIO = 0.4


def decompose_to_jamo(text: str) -> str:
    """한글 어절을 초성/중성/종성 단위로 분해한 문자열로 바꾼다. 한글이 아닌 문자는 그대로 둔다."""
    result: list[str] = []
    for ch in text:
        code = ord(ch)
        if HANGUL_BASE <= code <= HANGUL_LAST:
            offset = code - HANGUL_BASE
            cho = offset // (21 * 28)
            jung = (offset % (21 * 28)) // 28
            jong = offset % 28
            result.append(CHOSUNG[cho])
            result.append(JUNGSUNG[jung])
            if JONGSUNG[jong]:
                result.append(JONGSUNG[jong])
        else:
            result.append(ch)
    return "".join(result)


def levenshtein_distance(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)

    previous_row = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        current_row = [i] + [0] * len(b)
        for j, cb in enumerate(b, start=1):
            insert_cost = current_row[j - 1] + 1
            delete_cost = previous_row[j] + 1
            substitute_cost = previous_row[j - 1] + (0 if ca == cb else 1)
            current_row[j] = min(insert_cost, delete_cost, substitute_cost)
        previous_row = current_row
    return previous_row[-1]


def is_phonetically_similar(
    word_a: str,
    word_b: str,
    threshold_ratio: float = PHONETIC_SIMILARITY_THRESHOLD_RATIO,
) -> bool:
    """두 단어의 자모 시퀀스 편집거리가 임계값 이내면 발음 유사로 판정한다."""
    jamo_a = decompose_to_jamo(word_a)
    jamo_b = decompose_to_jamo(word_b)
    if not jamo_a and not jamo_b:
        return True

    distance = levenshtein_distance(jamo_a, jamo_b)
    threshold = threshold_ratio * max(len(jamo_a), len(jamo_b))
    return distance <= threshold
