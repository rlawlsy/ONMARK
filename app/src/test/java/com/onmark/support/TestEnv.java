package com.onmark.support;

import com.onmark.OnmarkApplication;
import com.zaxxer.hikari.HikariDataSource;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;
import java.util.function.IntFunction;
import java.util.stream.IntStream;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 시험 클래스 하나가 쓰는 환경: 전용 DB와 Redis 번호, 그리고 거기에 붙은 서버들.
 *
 * <p>흔히 쓰는 @SpringBootTest는 서버를 한 대만 띄운다. 여기서는 서버 두 대에 신청이 나뉘어 와도 정원이 맞는지
 * 봐야 하므로 직접 여러 대를 띄운다.
 */
public final class TestEnv implements AutoCloseable {

    static final String ADMIN_TOKEN = "test-token";

    private static final String DB_HOST = env("TEST_DB_HOST", "127.0.0.1");
    private static final int DB_PORT = Integer.parseInt(env("TEST_DB_PORT", "15432"));
    private static final String DB_USER = env("TEST_DB_USER", "postgres");
    private static final String DB_PASSWORD = env("TEST_DB_PASSWORD", "test");
    private static final String REDIS_HOST = env("TEST_REDIS_HOST", "127.0.0.1");
    private static final int REDIS_PORT = Integer.parseInt(env("TEST_REDIS_PORT", "16379"));

    /** 앱을 거치지 않고 DB와 Redis를 직접 보는 연결. */
    public final JdbcClient db;
    public final StringRedisTemplate redis;
    public final HikariDataSource dataSource;
    /** 앱은 이 중계기를 거쳐 붙는다. */
    public final Proxy dbProxy;
    public final Proxy redisProxy;

    private final String dbName;
    private final int redisDb;
    private final LettuceConnectionFactory redisConnections;
    private final List<App> apps = new ArrayList<>();

    /** number는 시험 클래스마다 달라야 한다. 클래스 여러 개가 동시에 돌아도 섞이지 않게 한다. */
    public TestEnv(int number) throws IOException {
        redisDb = number;
        dbName = "onmark_junit_" + number;
        onAdminDb("DROP DATABASE IF EXISTS " + dbName + " WITH (FORCE)", "CREATE DATABASE " + dbName);
        dataSource = connect(dbName);
        db = JdbcClient.create(dataSource);

        RedisStandaloneConfiguration config = new RedisStandaloneConfiguration(REDIS_HOST, REDIS_PORT);
        config.setDatabase(number);
        redisConnections = new LettuceConnectionFactory(config);
        redisConnections.afterPropertiesSet();
        redisConnections.start();
        redis = new StringRedisTemplate(redisConnections);
        flushRedis();

        dbProxy = new Proxy(DB_HOST, DB_PORT);
        redisProxy = new Proxy(REDIS_HOST, REDIS_PORT);
    }

    /** 서버를 한 대 띄운다. settings는 "REDIS_GATE=false"처럼 환경 변수 이름으로 적는다. */
    public App startApp(String... settings) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put("PORT", "0"); // 비어 있는 번호를 알아서 고른다
        values.put("HOST", "127.0.0.1");
        values.put("INSTANCE_ID", "app-" + (apps.size() + 1));
        values.put("DB_HOST", "127.0.0.1");
        values.put("DB_PORT", String.valueOf(dbProxy.port()));
        values.put("DB_NAME", dbName);
        values.put("DB_USER", DB_USER);
        values.put("DB_PASSWORD", DB_PASSWORD);
        values.put("DB_SSL", "false");
        values.put("REDIS_URL", "redis://127.0.0.1:" + redisProxy.port() + "/" + redisDb);
        values.put("DB_POOL", "5"); // 서버 여러 대가 동시에 떠도 DB 최대 연결 수(100)를 넘지 않게
        values.put("DB_CONNECT_TIMEOUT_MS", "15000"); // 정확성을 보는 시험이라, 시험 PC가 느려도 끊기지 않게
        values.put("ADMIN_TOKEN", ADMIN_TOKEN);
        values.put("PIN_SECRET", "test-pin-secret-not-real");
        values.put("SEED_SAMPLE", "false");
        for (String setting : settings) {
            String[] pair = setting.split("=", 2);
            values.put(pair[0], pair[1]);
        }
        String[] args = values.entrySet().stream().map(e -> "--" + e.getKey() + "=" + e.getValue()).toArray(String[]::new);
        App app = new App(new SpringApplicationBuilder(OnmarkApplication.class).registerShutdownHook(false).run(args));
        apps.add(app);
        waitReady(app);
        return app;
    }

    public void waitReady(App app) {
        until(app::isReady, 15_000, "앱이 DB와 Redis에 붙지 않음");
    }

    public int createEvent(int capacity) {
        return createEvent(capacity, 0);
    }

    public int createEvent(int capacity, int waitLimit) {
        return createEvent(capacity, waitLimit, -1000);
    }

    /** opensInMs가 양수면 그만큼 뒤에 열린다. */
    public int createEvent(int capacity, int waitLimit, long opensInMs) {
        return db.sql("""
                INSERT INTO events (title, capacity, remaining, opens_at, wait_limit)
                VALUES ('시험 행사', :capacity, :capacity, now() + :ms * interval '1 millisecond', :waitLimit) RETURNING id
                """).param("capacity", capacity).param("ms", opensInMs).param("waitLimit", waitLimit)
                .query(Integer.class).single();
    }

    /** DB에 실제로 남은 상태. */
    public record Seats(int capacity, int remaining, int taken, int waiting, int tickets) {
    }

    public Seats seats(int eventId) {
        return db.sql("""
                SELECT capacity, remaining,
                  (SELECT count(*) FROM registrations WHERE event_id = e.id) AS taken,
                  (SELECT count(*) FROM waitlist WHERE event_id = e.id) AS waiting,
                  (SELECT count(DISTINCT ticket_no) FROM registrations WHERE event_id = e.id) AS tickets
                FROM events e WHERE id = :id
                """).param("id", eventId).query(Seats.class).single();
    }

    @Override
    public void close() throws IOException {
        together(apps.size(), i -> {
            apps.get(i).context.close();
            return null;
        });
        dbProxy.close();
        redisProxy.close();
        dataSource.close();
        flushRedis();
        redisConnections.destroy();
        onAdminDb("DROP DATABASE IF EXISTS " + dbName + " WITH (FORCE)");
    }

    // ---------- 어디서나 쓰는 도구 ----------

    /** n명이 한꺼번에 한다. 답은 번호 순서대로 온다. */
    public static <T> List<T> together(int n, IntFunction<T> action) {
        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<T>> running = IntStream.range(0, n).mapToObj(i -> threads.submit(() -> action.apply(i))).toList();
            List<T> results = new ArrayList<>();
            for (Future<T> one : running) {
                results.add(one.get());
            }
            return results;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public static void until(BooleanSupplier done, long ms, String message) {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            if (done.getAsBoolean()) {
                return;
            }
            sleep(50);
        }
        throw new AssertionError(message);
    }

    public static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /** n번째 학생의 학번. */
    public static String sid(int n) {
        return String.valueOf(20_000_000 + n);
    }

    private void flushRedis() {
        redis.execute((RedisCallback<Object>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
    }

    private static HikariDataSource connect(String name) {
        HikariDataSource source = new HikariDataSource();
        source.setJdbcUrl("jdbc:postgresql://" + DB_HOST + ":" + DB_PORT + "/" + name);
        source.setUsername(DB_USER);
        source.setPassword(DB_PASSWORD);
        source.setMaximumPoolSize(2);
        return source;
    }

    private static void onAdminDb(String... commands) {
        try (HikariDataSource admin = connect("postgres")) {
            for (String command : commands) {
                JdbcClient.create(admin).sql(command).update();
            }
        }
    }

    private static String env(String name, String fallback) {
        return System.getenv().getOrDefault(name, fallback);
    }
}
