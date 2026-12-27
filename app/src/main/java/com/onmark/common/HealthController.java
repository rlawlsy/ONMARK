package com.onmark.common;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {

    private final JdbcClient jdbc;
    private final RedisStatus redis;
    private final OnmarkProperties props;
    private final Warmup warmup;

    HealthController(JdbcClient jdbc, RedisStatus redis, OnmarkProperties props, Warmup warmup) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.props = props;
        this.warmup = warmup;
    }

    /** ALB가 보는 주소. DB가 멈췄다고 서버까지 빼면 안 되므로 앱이 살아 있는지만 답한다. 몸을 푸는 중이면 503. */
    @GetMapping("/healthz")
    ResponseEntity<Map<String, Object>> healthz() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", warmup.isDone());
        body.put("instance", props.instance());
        body.put("version", props.version());
        return ResponseEntity.status(warmup.isDone() ? 200 : 503).body(body);
    }

    @GetMapping("/readyz")
    Map<String, Object> readyz() {
        jdbc.sql("SELECT 1").query(Integer.class).single();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("db", "ok");
        body.put("redis", redis.isReady() ? "ok" : "down");
        body.put("instance", props.instance());
        return body;
    }
}
