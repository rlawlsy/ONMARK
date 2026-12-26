package com.onmark.common;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/** 학생회 주소로 온 요청은 컨트롤러에 가기 전에 여기서 토큰을 확인한다. 어느 주소에 걸지는 WebConfig에 있다. */
@Component
class AdminInterceptor implements HandlerInterceptor {

    static class UnauthorizedException extends RuntimeException {
    }

    private final byte[] token;

    AdminInterceptor(OnmarkProperties props) {
        this.token = props.adminToken().getBytes(StandardCharsets.UTF_8);
    }

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
        String header = req.getHeader("X-Admin-Token");
        byte[] given = (header == null ? "" : header).getBytes(StandardCharsets.UTF_8);
        // equals는 다른 글자를 만나면 바로 끝나, 걸린 시간으로 앞 글자부터 맞춰 볼 수 있다. isEqual은 늘 끝까지 비교한다.
        if (token.length == 0 || !MessageDigest.isEqual(given, token)) {
            throw new UnauthorizedException();
        }
        return true;
    }
}
