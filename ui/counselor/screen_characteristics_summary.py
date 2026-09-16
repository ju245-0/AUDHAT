from statistics import mean

from PyQt5.QtWidgets import QLabel, QScrollArea, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_trials
from report.counselor_aggregates import (
    accuracy_by_length_bucket,
    block_stats,
    low_confidence_trials,
    response_delay_outliers,
    word_position_error_rates,
)
from report.dictation_report import build_session_summary
from report.interpretation_guard import (
    template_dominant_error_type,
    template_late_block_decline,
    template_late_position_error,
    template_length_effect,
    template_low_confidence_present,
    template_response_delay_outlier,
)
from ui.counselor_design_tokens import COLOR_CAPTION_TEXT, COLOR_CARD_BACKGROUND, COLOR_TITLE_TEXT
from ui.counselor.widgets_common import DisclaimerBanner, SectionTitle


class _ObservationCard(QWidget):
    def __init__(self, text: str, is_reference: bool = False, parent=None):
        super().__init__(parent)
        self.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 8px;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 10, 14, 10)

        marker = "○ " if is_reference else "● "
        label = QLabel(marker + text)
        label.setWordWrap(True)
        color = COLOR_CAPTION_TEXT if is_reference else COLOR_TITLE_TEXT
        label.setStyleSheet(f"color: {color}; background: transparent;")
        layout.addWidget(label)


class CharacteristicsSummaryScreen(QWidget):
    """3-10. 수행 특성 요약. interpretation_guard 템플릿 엔진으로만 문구를 생성한다."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        self.session_id = session_id

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)

        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("수행 특성 요약"))
        self.cards_container = QVBoxLayout()
        self.layout.addLayout(self.cards_container)
        self.layout.addWidget(DisclaimerBanner())
        self.layout.addStretch(1)

        self.refresh()

    def refresh(self) -> None:
        while self.cards_container.count():
            item = self.cards_container.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        trials = load_session_trials(self.session_id)
        if not trials:
            self.cards_container.addWidget(_ObservationCard("아직 수행 데이터가 없습니다."))
            return

        summary = build_session_summary(self.session_id, trials[0].user_id, trials)
        blocks = block_stats(trials)
        observations: list[tuple[str, bool]] = []

        if len(blocks) >= 2:
            text = template_late_block_decline(blocks[0].accuracy_mean, blocks[-1].accuracy_mean)
            if text:
                observations.append((text, False))

        text = template_dominant_error_type(summary.error_type_profile)
        if text:
            observations.append((text, False))

        by_length = accuracy_by_length_bucket(trials)
        if "short" in by_length and "long" in by_length:
            text = template_length_effect(by_length["short"], by_length["long"])
            if text:
                observations.append((text, False))

        position_rates = word_position_error_rates(trials)
        text = template_late_position_error(position_rates["early"], position_rates["late"])
        if text:
            observations.append((text, False))

        text = template_low_confidence_present(bool(low_confidence_trials(trials)))
        if text:
            observations.append((text, False))

        delays = [t.response_delay_sec for t in trials if t.response_delay_sec is not None]
        if len(delays) >= 2:
            mean_delay = mean(delays)
            sd_delay = summary.response_delay_stats.sd
            for outlier in response_delay_outliers(trials, mean_delay, sd_delay):
                text = template_response_delay_outlier(outlier.trial_index, outlier.response_delay_sec, mean_delay, sd_delay)
                if text:
                    observations.append((text, True))  # 발화지연 관련 -> 참고 지표 마커

        if not observations:
            observations.append(("뚜렷한 특이 패턴이 관찰되지 않음", False))

        for text, is_reference in observations:
            self.cards_container.addWidget(_ObservationCard(text, is_reference))
