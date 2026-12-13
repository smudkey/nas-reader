import pytest

from app.preferences import validated_preferences


def test_saved_width_strategy_keeps_legacy_number_and_preserves_a_valid_choice():
    assert validated_preferences({"textWidth": 640}) == {"textWidth": 640}
    for mode in ("auto", "fixed", "fill"):
        assert validated_preferences({"textWidth": 800, "textWidthMode": mode}) == {
            "textWidth": 800, "textWidthMode": mode
        }
    with pytest.raises(ValueError):
        validated_preferences({"textWidthMode": "invalid"})


def test_reader_columns_fit_and_crop_accept_only_valid_values():
    assert validated_preferences({"readingColumns": 2, "pdfFit": "page", "pdfCrop": True}) == {
        "readingColumns": 2, "pdfFit": "page", "pdfCrop": True
    }
    assert validated_preferences({"readingColumns": "auto", "epubTypography": "publisher"}) == {
        "readingColumns": "auto", "epubTypography": "publisher"
    }
    assert validated_preferences({"epubTypography": "custom"}) == {"epubTypography": "custom"}
    for key, value in [("readingColumns", True), ("readingColumns", 2.0), ("readingColumns", 3),
                       ("readingColumns", "2"), ("epubTypography", []), ("pdfFit", "zoom"), ("pdfCrop", "true")]:
        with pytest.raises(ValueError):
            validated_preferences({key: value})
