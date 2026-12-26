package com.onmark.event;

import com.onmark.common.OnmarkProperties;
import com.onmark.common.RedisStatus;
import com.onmark.common.SingleFlight;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.LongAdder;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * 행사 화면용 캐시. Redis(2초) → DB 순서로 찾고, DB가 멈춘 동안에는 이 서버가 마지막으로 받은 값을 보여 준다.
 * 보는 화면에만 쓰고 신청 판정에는 쓰지 않는다.
 */
@Component
class EventCache {

    /** status는 X-Cache 헤더로 나간다: HIT(Redis), MISS(DB), STALE(마지막으로 받은 값). */
    record Cached<T>(T value, String status) {
    }

    private record Last(Object value, long at, long failedAt) {
    }

    static final String LIST = "cache:events";
    private static final String KEY = "cache:event:";

    static String key(int id) {
        return KEY + id;
    }

    private static final Logger log = LoggerFactory.getLogger(EventCache.class);
    private static final long STALE_MAX_MS = 5 * 60_000;
    /** DB가 방금 실패했으면 이 시간 동안은 묻지 않는다. 물을 때마다 사용자가 몇 초씩 기다리기 때문이다. */
    private static final long RETRY_DB_MS = 2000;

    private final StringRedisTemplate redis;
    private final RedisStatus redisStatus;
    private final SingleFlight singleFlight;
    private final JsonMapper json;
    private final boolean enabled;
    private final Duration ttl;

    private final ConcurrentHashMap<String, Last> last = new ConcurrentHashMap<>();
    final LongAdder hits = new LongAdder();
    final LongAdder misses = new LongAdder();

    EventCache(StringRedisTemplate redis, RedisStatus redisStatus, SingleFlight singleFlight, JsonMapper json,
            OnmarkProperties props) {
        this.redis = redis;
        this.redisStatus = redisStatus;
        this.singleFlight = singleFlight;
        this.json = json;
        this.enabled = props.cacheEnabled();
        this.ttl = Duration.ofSeconds(props.cacheTtlSec());
    }

    /** load는 DB에서 찾는 방법이다. 없으면 null을 돌려준다. */
    @SuppressWarnings("unchecked") // 키마다 값의 종류가 정해져 있다
    <T> Cached<T> get(String key, TypeReference<T> type, Supplier<T> load) {
        T hit = read(key, type);
        if (hit != null) {
            hits.increment();
            remember(key, hit);
            return new Cached<>(hit, "HIT");
        }
        misses.increment();

        long now = System.currentTimeMillis();
        Last old = last.get(key);
        boolean usable = old != null && now - old.at < STALE_MAX_MS;
        if (usable && old.failedAt > 0) {
            if (now - old.failedAt < RETRY_DB_MS) {
                return new Cached<>((T) old.value, "STALE");
            }
            // DB가 돌아왔는지는 한 명만 물어본다. 그동안 온 사람들은 위에서 마지막 값을 바로 받는다.
            last.replace(key, old, new Last(old.value, old.at, now));
        }
        try {
            T value = singleFlight.run(key, () -> {
                T fresh = load.get();
                write(key, fresh);
                remember(key, fresh);
                return fresh;
            });
            return new Cached<>(value, "MISS");
        } catch (RuntimeException e) {
            if (!usable) {
                throw e;
            }
            last.computeIfPresent(key, (k, l) -> new Last(l.value, l.at, System.currentTimeMillis()));
            return new Cached<>((T) old.value, "STALE");
        }
    }

    /** 행사가 바뀌면 Redis의 예전 값을 지운다. 실패해도 2초 뒤 사라진다. */
    void evict(int id) {
        if (!redisStatus.isReady()) {
            return;
        }
        try {
            redis.delete(List.of(LIST, key(id)));
        } catch (RuntimeException e) {
            log.warn("cache_del_fail: {}", e.getMessage());
        }
    }

    /** 모두 지우고 적중률도 처음부터 다시 센다. 부하 시험 초기화에만 쓴다. */
    void clear() {
        if (redisStatus.isReady()) {
            redis.delete(LIST);
            redis.delete(redis.keys(KEY + "*"));
        }
        hits.reset();
        misses.reset();
    }

    private void remember(String key, Object value) {
        if (value == null) {
            last.remove(key);
        } else {
            last.put(key, new Last(value, System.currentTimeMillis(), 0));
        }
    }

    private <T> T read(String key, TypeReference<T> type) {
        if (!enabled || !redisStatus.isReady()) {
            return null;
        }
        try {
            String text = redis.opsForValue().get(key);
            return text == null ? null : json.readValue(text, type);
        } catch (RuntimeException e) {
            log.warn("cache_get_fail: {}", e.getMessage());
            return null;
        }
    }

    private void write(String key, Object value) {
        if (value == null || !enabled || !redisStatus.isReady()) {
            return;
        }
        try {
            redis.opsForValue().set(key, json.writeValueAsString(value), ttl);
        } catch (RuntimeException e) {
            log.warn("cache_set_fail: {}", e.getMessage());
        }
    }
}
