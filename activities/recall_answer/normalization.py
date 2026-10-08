import unicodedata

TRAILING_PUNCTUATION = ".,! ?~".replace(" ", "")


def normalize_answer(text: str) -> str:
    normalized = unicodedata.normalize("NFC", text.strip())
    normalized = "".join(normalized.split()).lower()
    return normalized.rstrip(TRAILING_PUNCTUATION)


def normalize_response_units(response_text: str, required_unit_count: int) -> list[str]:
    if required_unit_count < 1:
        raise ValueError("required_unit_count must be positive")
    if required_unit_count == 1:
        return [normalize_answer(response_text)]
    return [normalize_answer(unit) for unit in response_text.split(",")]
