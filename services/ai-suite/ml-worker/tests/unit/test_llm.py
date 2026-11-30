"""Kiểm thử việc chọn nhà cung cấp mô hình ngôn ngữ."""

from __future__ import annotations

import pytest

from ml_worker.core.config import get_settings
from ml_worker.services import llm


@pytest.fixture(autouse=True)
def clear_caches() -> None:
    """Cấu hình và mô hình đều được nhớ đệm, phải xoá giữa các test."""
    get_settings.cache_clear()
    llm.get_chat_model.cache_clear()
    yield
    get_settings.cache_clear()
    llm.get_chat_model.cache_clear()


def test_mock_provider_needs_no_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.setenv("GEMINI_API_KEY", "")

    model = llm.get_chat_model()

    assert model.invoke("bất kỳ câu gì").content == llm.MOCK_REPLY


def test_mock_provider_makes_no_network_call(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "mock")

    # Nếu bản mock lỡ gọi mạng thì test phải đỏ, chứ không được im lặng đi qua.
    def explode(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("mock provider không được gọi mạng")

    monkeypatch.setattr("socket.socket.connect", explode)

    assert llm.get_chat_model().invoke("xin chào").content == llm.MOCK_REPLY


def test_gemini_without_key_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "")

    with pytest.raises(llm.LlmNotConfiguredError, match="GEMINI_API_KEY"):
        llm.get_chat_model()


def test_gemini_uses_openai_compatible_endpoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "khoa-gia-de-test")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.6-flash")

    model = llm.get_chat_model()

    assert model.model_name == "gemini-3.6-flash"
    assert "generativelanguage.googleapis.com" in str(model.openai_api_base)


def test_unknown_provider_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "khong-ton-tai")

    with pytest.raises(llm.LlmNotConfiguredError, match="không hợp lệ"):
        llm.get_chat_model()


@pytest.mark.parametrize(
    ("provider", "expected"),
    [("mock", "mock"), ("gemini", "gemini-3.6-flash"), ("anthropic", "deepseek-v4.1-flash-1017")],
)
def test_active_model_name(monkeypatch: pytest.MonkeyPatch, provider: str, expected: str) -> None:
    monkeypatch.setenv("LLM_PROVIDER", provider)
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.6-flash")
    monkeypatch.setenv("ANTHROPIC_MODEL", "deepseek-v4.1-flash-1017")

    assert llm.active_model_name() == expected


def test_max_tokens_leaves_room_for_reasoning(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Gemini tính token suy luận ẩn vào tổng.

    Đo thực tế: prompt 17 + completion 168 nhưng tổng là 736, tức khoảng 551
    token suy luận. Đặt max_tokens thấp thì câu trả lời bị cắt cụt mà không báo
    lỗi gì, nên mặc định phải rộng rãi.
    """
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "khoa-gia-de-test")

    assert llm.get_chat_model().max_tokens >= 800


# ---------------------------------------------------------------------------
# Provider anthropic (proxy 1gw.gwai.cloud — endpoint /v1/messages)
# ---------------------------------------------------------------------------


def test_anthropic_without_key_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")

    with pytest.raises(llm.LlmNotConfiguredError, match="ANTHROPIC_API_KEY"):
        llm.get_chat_model()


def test_anthropic_without_base_url_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "khoa-gia-de-test")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "")

    with pytest.raises(llm.LlmNotConfiguredError, match="ANTHROPIC_BASE_URL"):
        llm.get_chat_model()


def test_anthropic_without_model_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "khoa-gia-de-test")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://1gw.gwai.cloud")
    monkeypatch.setenv("ANTHROPIC_MODEL", "")

    with pytest.raises(llm.LlmNotConfiguredError, match="ANTHROPIC_MODEL"):
        llm.get_chat_model()


def test_anthropic_uses_messages_endpoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Proxy chỉ phục vụ /v1/messages, nên base URL phải trỏ đúng host.

    Nếu cấu hình base URL kèm hậu tố `/v1` (kiểu OpenAI-compatible) thì SDK
    sẽ dựng thành `/v1/v1/messages` và server trả 404.
    """
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "khoa-gia-de-test")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://1gw.gwai.cloud")
    monkeypatch.setenv("ANTHROPIC_MODEL", "deepseek-v4.1-flash-1017")

    model = llm.get_chat_model()

    assert model.model == "deepseek-v4.1-flash-1017"
    assert str(model.anthropic_api_url).rstrip("/") == "https://1gw.gwai.cloud"
    # Anthropic bắt buộc có max_tokens — client phải tự đặt, không được để
    # SDK tự suy ra vì gateway là proxy, không phải Anthropic thật.
    assert model.max_tokens is not None and model.max_tokens > 0


# ---------------------------------------------------------------------------
# text_of — đọc nội dung mô hình bất kể provider trả về kiểu gì
# ---------------------------------------------------------------------------


def test_text_of_plain_string() -> None:
    class Fake:
        content = "  xin chào  "

    assert llm.text_of(Fake()) == "xin chào"


def test_text_of_anthropic_content_blocks() -> None:
    """Anthropic trả ``content`` là list block, không phải chuỗi.

    Đọc bằng ``str(message.content)`` sẽ ra chuỗi repr ⇒ mọi so khớp
    "bắt đầu bằng CO" đều hỏng trong im lặng.
    """

    class Fake:
        content = [
            {"type": "thinking", "thinking": "suy luận nội bộ", "signature": "abc"},
            {"type": "text", "text": "CO"},
        ]

    assert llm.text_of(Fake()) == "CO"


def test_text_of_skips_thinking_blocks() -> None:
    """Block "thinking" là suy luận nội bộ, không phải câu trả lời."""

    class Fake:
        content = [
            {"type": "thinking", "thinking": "đang suy nghĩ về box model"},
            {"type": "text", "text": "content, padding, border, margin"},
        ]

    result = llm.text_of(Fake())

    assert result == "content, padding, border, margin"
    assert "đang suy nghĩ" not in result


def test_text_of_joins_multiple_text_blocks() -> None:
    class Fake:
        content = [
            {"type": "text", "text": "dòng một"},
            {"type": "text", "text": "dòng hai"},
        ]

    assert llm.text_of(Fake()) == "dòng một\ndòng hai"


def test_text_of_missing_content_is_empty() -> None:
    class Fake:
        content = None

    assert llm.text_of(Fake()) == ""
    assert llm.text_of(object()) == ""
