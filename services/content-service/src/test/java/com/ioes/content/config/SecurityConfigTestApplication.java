package com.ioes.content.config;

import com.ioes.content.interfaces.rest.CategoryController;
import com.ioes.content.interfaces.rest.ContentExceptionHandler;
import com.ioes.content.interfaces.rest.CourseController;
import com.ioes.content.interfaces.rest.TopicController;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.data.jpa.JpaRepositoriesAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.DataSourceTransactionManagerAutoConfiguration;
import org.springframework.boot.autoconfigure.orm.jpa.HibernateJpaAutoConfiguration;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.FilterType;

/**
 * Cấu hình Spring Boot tối thiểu cho slice test trong gói này.
 *
 * <p>{@code ContentServiceApplication} bật {@code @EnableJpaAuditing}, nên nếu
 * {@code @WebMvcTest} dùng nó làm {@code @SpringBootConfiguration} thì Spring
 * vẫn dựng {@code jpaMappingContext} — mà slice test không nạp entity nên
 * metamodel rỗng ⇒ {@code "JPA metamodel must not be empty"}.
 *
 * <p>Class này nằm cùng package với test nên Spring Boot ưu tiên nó thay vì
 * class application chính. Chỉ 3 controller liên quan (topic, category, course)
 * được nạp — còn lại trong gói {@code interfaces.rest} không liên quan tới
 * luật truy cập đang test nên không kéo theo use case của chúng. Các
 * auto-config JPA/Flyway bị tắt vì mục tiêu của slice test chỉ là
 * {@code authorizeHttpRequests}, không cần database.
 */
@SpringBootConfiguration
@EnableAutoConfiguration(exclude = {
        DataSourceAutoConfiguration.class,
        DataSourceTransactionManagerAutoConfiguration.class,
        HibernateJpaAutoConfiguration.class,
        JpaRepositoriesAutoConfiguration.class
})
@ComponentScan(
        basePackages = "com.ioes.content.interfaces.rest",
        includeFilters = {
                @ComponentScan.Filter(
                        type = FilterType.ASSIGNABLE_TYPE,
                        classes = {TopicController.class, CategoryController.class, CourseController.class}),
                @ComponentScan.Filter(
                        type = FilterType.ASSIGNABLE_TYPE,
                        classes = ContentExceptionHandler.class)
        },
        useDefaultFilters = false)
public class SecurityConfigTestApplication {
}
