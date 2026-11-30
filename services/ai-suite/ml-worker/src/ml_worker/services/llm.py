"""Chọn mô hình ngôn ngữ theo cấu hình.

LangChain đã trừu tượng hoá sẵn qua ``BaseChatModel``, nên không cần tự dựng
lớp ``LlmProvider`` riêng. Đổi nhà cung cấp chỉ là đổi biến ``LLM_PROVIDER``,
đúng khuyến nghị RK-006 trong PROJECT_MANAGEMENT_PLAN về tránh khoá chặt vào
một nhà cung cấp.

Gemini, OpenAI và DeepSeek đều phơi endpoint tương thích OpenAI, nên dùng chung
``ChatOpenAI`` và chỉ đổi ``base_url``.
"""

from __future__ import annotations

from functools import lru_cache

from ioes_common import get_logger
from langchain_anthropic import ChatAnthropic
from langchain_core.language_models import BaseChatModel
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langchain_openai import ChatOpenAI

from ml_worker.core.config import get_settings

logger = get_logger(__name__)

MOCK_REPLY = (
    "[mock] Chưa cấu hình mô hình ngôn ngữ thật. "
    "Đặt LLM_PROVIDER=gemini và GEMINI_API_KEY để bật câu trả lời thật."
)


class LlmNotConfiguredError(RuntimeError):
    """Nhà cung cấp được chọn nhưng thiếu khoá API."""


def text_of(message: object) -> str:
    """Lấy phần TEXT của một AIMessage, bất kể provider trả về kiểu gì.

    Vì sao cần:
    - OpenAI/Gemini trả ``content`` là **chuỗi**.
    - Anthropic (và proxy kiểu Anthropic) trả ``content`` là **danh sách block**:
      ``[{"type": "thinking", ...}, {"type": "text", "text": "..."}]``.

    Nếu đọc thẳng bằng ``str(message.content)`` thì với Anthropic sẽ ra chuỗi
    repr của cả danh sách (``"[{'type': 'text', ...}]"``). Hậu quả: mọi so
    khớp "trả lời bắt đầu bằng CO" đều hỏng, và câu trả lời RAG bị đóng gói
    kèm khối suy luận của mô hình.

    Vì vậy mọi chỗ đọc nội dung mô hình phải đi qua đây.
    """
    content = getattr(message, "content", None)
    if content is None:
        return ""
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
                continue
            if not isinstance(block, dict):
                continue
            # Bỏ qua block "thinking" — đó là suy luận nội bộ của mô hình,
            # không phải câu trả lời cho người dùng.
            if block.get("type") != "text":
                continue
            text = block.get("text")
            if isinstance(text, str):
                parts.append(text)
        return "\n".join(parts).strip()
    return str(content).strip()


def _gemini(temperature: float | None = None) -> ChatOpenAI:
    settings = get_settings()
    temperature = settings.llm_temperature if temperature is None else temperature
    if not settings.gemini_api_key:
        raise LlmNotConfiguredError("LLM_PROVIDER=gemini nhưng GEMINI_API_KEY rỗng")
    return ChatOpenAI(
        model=settings.gemini_model,
        api_key=settings.gemini_api_key,
        base_url=settings.gemini_base_url,
        temperature=temperature,
        max_tokens=settings.rag_max_tokens,
        timeout=90,
        max_retries=2,
    )


def _openai(temperature: float | None = None) -> ChatOpenAI:
    settings = get_settings()
    temperature = settings.llm_temperature if temperature is None else temperature
    if not settings.openai_api_key:
        raise LlmNotConfiguredError("LLM_PROVIDER=openai nhưng OPENAI_API_KEY rỗng")
    return ChatOpenAI(
        model=settings.openai_model,
        api_key=settings.openai_api_key,
        temperature=temperature,
        max_tokens=settings.rag_max_tokens,
        timeout=90,
        max_retries=2,
    )


def _anthropic(temperature: float | None = None) -> BaseChatModel:
    """Nhà cung cấp dùng giao thức Anthropic (``/v1/messages``).

    Tách riêng khỏi nhánh OpenAI-compatible vì proxy như 1gw.gwai.cloud chỉ
    phục vụ endpoint Anthropic cho một số model: gọi ``/v1/chat/completions``
    với cùng key đó trả 403 ``model not allowed``.
    """
    settings = get_settings()
    temperature = settings.llm_temperature if temperature is None else temperature
    if not settings.anthropic_api_key:
        raise LlmNotConfiguredError("LLM_PROVIDER=anthropic nhưng ANTHROPIC_API_KEY rỗng")
    if not settings.anthropic_base_url:
        raise LlmNotConfiguredError("LLM_PROVIDER=anthropic nhưng ANTHROPIC_BASE_URL rỗng")
    if not settings.anthropic_model:
        raise LlmNotConfiguredError("LLM_PROVIDER=anthropic nhưng ANTHROPIC_MODEL rỗng")

    kwargs: dict[str, object] = {
        "model": settings.anthropic_model,
        "anthropic_api_key": settings.anthropic_api_key,
        "anthropic_api_url": settings.anthropic_base_url,
        "temperature": temperature,
        "max_tokens": settings.anthropic_max_tokens,
        "timeout": 90,
        "max_retries": 2,
    }
    return ChatAnthropic(**kwargs)  # type: ignore[arg-type]


def _mock(temperature: float | None = None) -> FakeListChatModel:
    """Mô hình giả, không gọi mạng. ``temperature`` nhận cho đủ giao diện.

    Cho phép chạy toàn bộ luồng RAG trong test mà không cần khoá API — tầng
    truy xuất vẫn thật, chỉ phần sinh câu trả lời là cố định.
    """
    return FakeListChatModel(responses=[MOCK_REPLY])


@lru_cache(maxsize=4)
def get_chat_model(temperature: float | None = None) -> BaseChatModel:
    """Mô hình ngôn ngữ đang cấu hình.

    ``temperature`` để ghi đè cho từng loại việc. Chuẩn hoá câu hỏi phải đặt 0:
    ở mức mặc định 0,7 cùng một câu hỏi cho ra bản viết lại khác nhau giữa các
    lần, nên kết quả truy xuất không lặp lại được — đo trên bộ câu hỏi chuẩn
    thấy tỉ lệ có tài liệu đúng nhảy giữa hai lần chạy liên tiếp.
    """
    settings = get_settings()
    if temperature is None:
        temperature = settings.llm_temperature
    provider = settings.llm_provider.strip().lower()

    builders = {
        "mock": _mock,
        "gemini": _gemini,
        "openai": _openai,
        "anthropic": _anthropic,
    }
    build = builders.get(provider)
    if build is None:
        raise LlmNotConfiguredError(
            f"LLM_PROVIDER='{provider}' không hợp lệ. "
            f"Chọn một trong: {', '.join(sorted(builders))}"
        )

    model = build()
    logger.info("llm_selected", provider=provider)
    return model


def active_model_name() -> str:
    """Tên mô hình đang dùng, để ghi vào chat_messages.model."""
    settings = get_settings()
    provider = settings.llm_provider.strip().lower()
    if provider == "gemini":
        return settings.gemini_model
    if provider == "openai":
        return settings.openai_model
    if provider == "anthropic":
        return settings.anthropic_model
    return "mock"
