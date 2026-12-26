package com.onmark.common;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Redis를 쓸 수 있는지 1초마다 확인해 둔다. Redis는 DB 앞의 거름망이라, 죽어 있으면 요청마다 기다리지 않고
 * 건너뛰어 DB로 간다.
 */
@Component
public class RedisStatus {

    private static final Logger log = LoggerFactory.getLogger(RedisStatus.class);

    private final StringRedisTemplate redis;
    private volatile boolean ready;

    RedisStatus(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public boolean isReady() {
        return ready;
    }

    @Scheduled(fixedDelay = 1000)
    void check() {
        boolean before = ready;
        try {
            redis.execute((RedisCallback<String>) RedisConnection::ping);
            ready = true;
            if (!before) {
                log.info("redis_ready");
            }
        } catch (DataAccessException e) {
            ready = false;
            if (before) {
                log.warn("redis_down: {}", e.getMessage());
            }
        }
    }
}
