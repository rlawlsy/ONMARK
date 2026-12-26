package com.onmark.stats;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** 학생이 쓰는 주소로 온 요청을 센다. 막지는 않는다. */
@Component
class RequestCounter implements HandlerInterceptor, WebMvcConfigurer {

    private final LiveStats stats;

    RequestCounter(LiveStats stats) {
        this.stats = stats;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/events/**", "/api/my");
    }

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
        if (handler instanceof HandlerMethod) { // 없는 주소는 세지 않는다
            stats.countRequest();
        }
        return true;
    }
}
