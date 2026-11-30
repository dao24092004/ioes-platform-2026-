package com.ioes.content.config;

import com.ioes.content.application.usecase.CategoryUseCase;
import com.ioes.content.application.usecase.CourseUseCase;
import com.ioes.content.application.usecase.CourseStructureUseCase;
import com.ioes.content.application.usecase.CreateTopicUseCase;
import com.ioes.content.application.usecase.DeleteTopicUseCase;
import com.ioes.content.application.usecase.GetTopicUseCase;
import com.ioes.content.application.usecase.UpdateTopicUseCase;
import com.ioes.content.interfaces.rest.CategoryController;
import com.ioes.content.interfaces.rest.CourseController;
import com.ioes.content.interfaces.rest.TopicController;
import com.ioes.common.security.JwtTokenProvider;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Kiểm tra quyền truy cập endpoint chủ đề (ADR-012).
 *
 * <p>Vì sao cần test này: {@code ContentServiceClient} của exam-suite gọi
 * {@code GET /api/v1/topics/{id}} để validate {@code topicId} khi tạo câu hỏi.
 * Nếu endpoint này bắt buộc JWT, service-to-service call không có credential
 * ⇒ 403 ⇒ mọi lần tạo câu hỏi fail với "Topic ... not found or inactive".
 * Vì vậy {@code GET /api/v1/topics/**} phải công khai, còn ghi thì chỉ quản trị.
 *
 * <p>Đây là slice test ({@code @WebMvcTest}) chứ không phải {@code @SpringBootTest}:
 * schema của content-service dùng Postgres-specific (extension {@code ltree},
 * enum type) nên H2 không dựng được — và mục tiêu của test chỉ là
 * {@code authorizeHttpRequests}, không cần database thật.
 */
@WebMvcTest(controllers = {TopicController.class, CategoryController.class, CourseController.class})
@Import(SecurityConfig.class)
class SecurityConfigTopicsTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private JwtTokenProvider jwtTokenProvider;

    @MockBean
    private CreateTopicUseCase createTopicUseCase;

    @MockBean
    private UpdateTopicUseCase updateTopicUseCase;

    @MockBean
    private DeleteTopicUseCase deleteTopicUseCase;

    @MockBean
    private GetTopicUseCase getTopicUseCase;

    @MockBean
    private CategoryUseCase categoryUseCase;

    @MockBean
    private CourseUseCase courseUseCase;

    @MockBean
    private CourseStructureUseCase courseStructureUseCase;

    /** Token không hợp lệ ⇒ filter bỏ qua ⇒ request đi tiếp dưới dạng anonymous. */
    private void givenAnonymous() {
        when(jwtTokenProvider.validateToken(anyString())).thenReturn(null);
    }

    @Test
    @DisplayName("GET /api/v1/topics/{id} cho phép anonymous — exam-suite cần đọc để validate topicId")
    void should_AllowAnonymous_When_GetTopicById() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/topics/{id}", "00000000-0000-0000-0000-000000000001"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("GET /api/v1/topics cho phép anonymous")
    void should_AllowAnonymous_When_ListTopics() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/topics"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("GET /api/v1/topics/{id}/exists cho phép anonymous")
    void should_AllowAnonymous_When_TopicExists() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/topics/{id}/exists", "00000000-0000-0000-0000-000000000001"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("GET /api/v1/topics/{id}/children cho phép anonymous")
    void should_AllowAnonymous_When_GetTopicChildren() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/topics/{id}/children", "00000000-0000-0000-0000-000000000001"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("POST /api/v1/topics bị chặn với anonymous — chỉ quản trị được tạo topic")
    void should_DenyAnonymous_When_CreateTopic() throws Exception {
        givenAnonymous();
        mockMvc.perform(post("/api/v1/topics")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Test Topic\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("POST /api/v1/topics được phép với admin")
    void should_AllowAdmin_When_CreateTopic() throws Exception {
        givenAnonymous();
        when(createTopicUseCase.execute(any())).thenReturn(null);
        mockMvc.perform(post("/api/v1/topics")
                        .with(SecurityMockMvcRequestPostProcessors.user("admin")
                                .authorities(new SimpleGrantedAuthority("super_admin")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Test Topic\",\"description\":\"d\"}"))
                .andExpect(status().isCreated());
    }

    @Test
    @DisplayName("GET /api/v1/courses vẫn yêu cầu đăng nhập — không nới rộng ngoài phạm vi topic")
    void should_RequireAuth_When_ListCourses() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/courses"))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("GET /api/v1/categories vẫn công khai")
    void should_AllowAnonymous_When_ListCategories() throws Exception {
        givenAnonymous();
        mockMvc.perform(get("/api/v1/categories"))
                .andExpect(status().isOk());
    }
}
