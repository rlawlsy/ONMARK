package com.onmark.stats;

import com.onmark.common.OnmarkProperties;
import com.onmark.common.RedisStatus;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.LongAdder;
import java.util.stream.LongStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisOperations;
import org.springframework.data.redis.core.SessionCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations.TypedTuple;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 오픈 상황판에 쓰는 초 단위 집계와 서버 생존 신호. 서버마다 1초에 한 번 Redis에 모은다.
 * 신청을 처리하는 길에서는 메모리의 숫자만 올리므로, Redis가 느려도 신청이 늦어지지 않는다.
 */
@Component
public class LiveStats {

    /** 신청 결과. 중복·오픈 전처럼 자리와 상관없는 거절은 세지 않는다. */
    public enum Outcome {
        OK, FULL, FAIL
    }

    /** t는 그 초의 시각(ms)이다. */
    public record Second(long t, long ok, long full, long fail) {
    }

    public record Server(String id, boolean alive, long lastSeenMs, long load, String version) {
    }

    /** shared가 false면 Redis가 없어 이 서버가 처리한 것만 센 값이다. */
    public record Live(boolean shared, List<Server> servers, List<Second> seconds) {
    }

    /** 한 초의 집계. sent는 Redis에 이미 보낸 수이고 flush만 쓴다. */
    private static class Bucket {
        final ConcurrentHashMap<String, LongAdder> counts = new ConcurrentHashMap<>();
        final Map<String, Long> sent = new HashMap<>();

        long get(String field) {
            LongAdder n = counts.get(field);
            return n == null ? 0 : n.sum();
        }
    }

    private static final Logger log = LoggerFactory.getLogger(LiveStats.class);
    private static final int KEEP_SEC = 60;
    private static final long ALIVE_MS = 3000;
    private static final long FORGET_MS = 600_000;
    private static final String SERVERS = "servers";
    private static final String ALL = "all";

    private final StringRedisTemplate redis;
    private final RedisStatus redisStatus;
    private final OnmarkProperties props;
    private final ConcurrentHashMap<Long, Bucket> own = new ConcurrentHashMap<>(); // 초 → 이 서버의 집계

    LiveStats(StringRedisTemplate redis, RedisStatus redisStatus, OnmarkProperties props) {
        this.redis = redis;
        this.redisStatus = redisStatus;
        this.props = props;
    }

    public void count(int eventId, Outcome outcome) {
        add(field(eventId, outcome));
    }

    /** 학생이 쓰는 주소로 온 요청 수. 서버마다 얼마나 바쁜지 보여 준다. */
    void countRequest() {
        add(ALL);
    }

    private void add(String field) {
        own.computeIfAbsent(System.currentTimeMillis() / 1000, s -> new Bucket())
                .counts.computeIfAbsent(field, f -> new LongAdder()).increment();
    }

    private static String field(int eventId, Outcome outcome) {
        return eventId + ":" + outcome.name().toLowerCase();
    }

    /** 지난번에 보낸 뒤로 늘어난 만큼만 보낸다. 다른 서버들도 같은 키에 더하므로 합계가 된다. */
    @Scheduled(fixedDelay = 1000)
    void flush() {
        long now = System.currentTimeMillis();
        long sec = now / 1000;
        own.keySet().removeIf(s -> s < sec - KEEP_SEC - 5);
        boolean ready = redisStatus.isReady();
        try {
            for (Map.Entry<Long, Bucket> entry : own.entrySet()) {
                send("stat:" + entry.getKey(), entry.getValue(), ready);
            }
            if (!ready) {
                return;
            }
            redis.opsForZSet().add(SERVERS, props.instance(), now);
            redis.opsForZSet().removeRangeByScore(SERVERS, 0, now - FORGET_MS);
            redis.opsForValue().set("load:" + props.instance(), ownCount(sec - 1) + " " + props.version(), Duration.ofSeconds(5));
        } catch (DataAccessException e) {
            log.warn("stats_flush_fail: {}", e.getMessage());
        }
    }

    /** Redis가 없으면 보내지 않고 보낸 것으로 친다. */
    private void send(String key, Bucket bucket, boolean ready) {
        boolean changed = false;
        for (String field : bucket.counts.keySet()) {
            long total = bucket.get(field);
            Long before = bucket.sent.put(field, total);
            long added = total - (before == null ? 0 : before);
            if (ready && added > 0) {
                redis.opsForHash().increment(key, field, added);
                changed = true;
            }
        }
        if (changed) {
            redis.expire(key, Duration.ofSeconds(KEEP_SEC * 2));
        }
    }

    private long ownCount(long sec) {
        Bucket bucket = own.get(sec);
        return bucket == null ? 0 : bucket.get(ALL);
    }

    /** 최근 60초의 신청 결과와 서버 상태. 마지막 1초는 아직 덜 모였을 수 있어 뺀다. */
    public Live live(int eventId) {
        long end = System.currentTimeMillis() / 1000 - 2;
        List<Long> secs = LongStream.rangeClosed(end - KEEP_SEC + 1, end).boxed().toList();
        if (redisStatus.isReady()) {
            try {
                return new Live(true, readServers(), readSeconds(eventId, secs));
            } catch (DataAccessException e) {
                log.warn("stats_read_fail: {}", e.getMessage());
            }
        }
        List<Second> seconds = secs.stream().map(s -> {
            Bucket b = own.getOrDefault(s, new Bucket());
            return new Second(s * 1000, b.get(field(eventId, Outcome.OK)), b.get(field(eventId, Outcome.FULL)),
                    b.get(field(eventId, Outcome.FAIL)));
        }).toList();
        return new Live(false, List.of(new Server(props.instance(), true, 0, ownCount(end), props.version())), seconds);
    }

    private List<Second> readSeconds(int eventId, List<Long> secs) {
        // 60번 묻고 60번 기다리는 대신, 질문을 한꺼번에 보내고 답도 한꺼번에 받는다.
        List<Object> fields = List.of(field(eventId, Outcome.OK), field(eventId, Outcome.FULL), field(eventId, Outcome.FAIL));
        List<Object> found = redis.executePipelined(new SessionCallback<Object>() {
            @Override
            public <K, V> Object execute(RedisOperations<K, V> same) { // 이 안에서 redis로 보낸 것은 모두 한 묶음이 된다
                secs.forEach(s -> redis.opsForHash().multiGet("stat:" + s, fields));
                return null; // 답은 묶음이 끝난 뒤 found로 온다
            }
        });
        List<Second> seconds = new ArrayList<>();
        for (int i = 0; i < secs.size(); i++) {
            List<?> n = (List<?>) found.get(i);
            seconds.add(new Second(secs.get(i) * 1000, number(n.get(0)), number(n.get(1)), number(n.get(2))));
        }
        return seconds;
    }

    private static long number(Object value) {
        return value == null ? 0 : Long.parseLong(value.toString());
    }

    private List<Server> readServers() {
        long now = System.currentTimeMillis();
        List<Server> servers = new ArrayList<>();
        for (TypedTuple<String> seen : redis.opsForZSet().rangeWithScores(SERVERS, 0, -1)) {
            String id = seen.getValue();
            long age = Math.max(now - seen.getScore().longValue(), 0);
            boolean alive = age < ALIVE_MS;
            String saved = redis.opsForValue().get("load:" + id); // "요청수 버전". 5초 지나면 사라진다
            String[] load = (saved == null ? "0 " : saved).split(" ", 2);
            servers.add(new Server(id, alive, age, alive ? Long.parseLong(load[0]) : 0, load[1]));
        }
        servers.sort(Comparator.comparing(Server::id));
        return servers;
    }
}
