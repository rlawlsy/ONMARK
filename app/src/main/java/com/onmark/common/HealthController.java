package com.onmark.common;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {

    private final JdbcClient jdbc;
    private final RedisStatus redis;
    private final OnmarkProperties props;

    HealthController(JdbcClient jdbc, RedisStatus redis, OnmarkProperties props) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.props = props;
    }

    /** ALB가 보는 주소. DB가 멈췄다고 서버까지 빼면 안 되므로 앱이 살아 있는지만 답한다. */
    @GetMapping("/healthz")
    Map<String, Object> healthz() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", true);
        body.put("instance", props.instance());
        body.put("version", props.version());
        return body;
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
