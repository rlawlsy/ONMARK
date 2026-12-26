package com.onmark.common;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.ContentCachingResponseWrapper;

/** 모든 응답에 공통 헤더를 붙이고, 1초 넘게 걸린 요청을 남긴다. */
@Component
class ResponseFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(ResponseFilter.class);

    private final String instance;

    ResponseFilter(OnmarkProperties props) {
        this.instance = props.instance();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        long started = System.nanoTime();
        res.setHeader("X-Instance", instance);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "no-store"); // 화면 파일은 WebConfig가 다른 값으로 바꾼다
        res.setHeader("Content-Security-Policy",
                "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        // Spring은 JSON을 길이 없이 나눠 보낸다. 길이가 없으면 CloudFront가 압축하지 않으므로 모았다가 한 번에 보낸다.
        ContentCachingResponseWrapper whole = new ContentCachingResponseWrapper(res);
        try {
            chain.doFilter(req, whole);
        } finally {
            whole.copyBodyToResponse();
            long ms = (System.nanoTime() - started) / 1_000_000;
            if (ms > 1000) {
                log.atWarn().addKeyValue("path", req.getRequestURI()).addKeyValue("ms", ms).log("slow_request");
            }
        }
    }
}
