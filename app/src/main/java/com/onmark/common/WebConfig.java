package com.onmark.common;

import java.time.Duration;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** 학생회 주소에 토큰 확인을 걸고, 빌드된 화면(app/public)을 내보낸다. */
@Configuration
class WebConfig implements WebMvcConfigurer {

    private static final String PUBLIC = "file:public/";

    private final AdminInterceptor admin;

    WebConfig(AdminInterceptor admin) {
        this.admin = admin;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(admin).addPathPatterns("/api/admin/**", "/admin/reset");
    }

    /**
     * 수정 시각(Last-Modified)은 쓰지 않는다. 배포를 되돌리면 파일이 더 옛것이 되는데, 그러면 "바뀌지 않았다"고 답해
     * 브라우저가 없어진 새 버전 화면을 계속 쓰게 된다.
     */
    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        // assets/의 파일 이름에는 내용 해시가 들어 있어 오래 저장해도 된다.
        registry.addResourceHandler("/assets/**").addResourceLocations(PUBLIC + "assets/").setUseLastModified(false)
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable());
        registry.addResourceHandler("/**").addResourceLocations(PUBLIC).setUseLastModified(false)
                .setCacheControl(CacheControl.noCache());
    }

    /**
     * 화면 주소는 모두 같은 index.html이 받고, 어떤 화면인지는 브라우저가 주소를 보고 나눈다.
     * "forward:/index.html"은 쓰지 않는다. Tomcat이 응답을 먼저 닫아 ResponseFilter가 모아 둔 내용이 버려진다.
     */
    @RestController
    static class Pages {

        private final Resource index = new FileSystemResource("public/index.html");

        @GetMapping({"/", "/my", "/admin", "/e/{id:\\d{1,9}}", "/admin/e/{id:\\d{1,9}}"})
        ResponseEntity<Resource> index() {
            if (!index.exists()) {
                throw new NotFoundException("not_found");
            }
            return ResponseEntity.ok().contentType(MediaType.TEXT_HTML).cacheControl(CacheControl.noCache()).body(index);
        }
    }
}
