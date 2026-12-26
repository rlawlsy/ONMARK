package com.onmark;

import static com.onmark.support.Reply.tally;
import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.sleep;
import static com.onmark.support.TestEnv.together;
import static com.onmark.support.TestEnv.until;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/** DB·Redis 장애와 서버 중단 뒤에도 남은 자리가 사라지지 않는지 본다. */
class FailureTest {

    static final int SEAT_TTL_SEC = 2;
    static TestEnv env;
    static App app;

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(2);
        app = env.startApp("SEAT_TTL_SEC=" + SEAT_TTL_SEC, "DB_CONNECT_TIMEOUT_MS=3000"); // 운영과 같은 3초
    }

    /** 끊은 것을 되돌리고, 다음 시험은 다 붙은 뒤에 시작한다. */
    @AfterEach
    void recover() {
        env.dbProxy.restore();
        env.redisProxy.restore();
        env.waitReady(app);
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    static Map<String, Integer> register(int event, int from, int count) {
        return tally(together(count, i -> app.register(event, sid(from + i))));
    }

    static void assertFull(int event, int capacity) {
        assertThat(env.seats(event).remaining()).isZero();
        assertThat(env.seats(event).taken()).isEqualTo(capacity);
    }

    @Test
    void DB가_끊긴_동안_실패한_신청은_자리를_없애지_않는다() {
        int event = env.createEvent(10);
        assertThat(register(event, 0, 2)).isEqualTo(Map.of("OK", 2));

        env.dbProxy.cut();
        assertThat(register(event, 100, 5)).isEqualTo(Map.of("HTTP 503", 5));
        env.dbProxy.restore();
        env.waitReady(app);

        assertThat(register(event, 200, 20)).isEqualTo(Map.of("OK", 8, "SOLD_OUT", 12));
        assertFull(event, 10);
    }

    @Test
    void 서버가_자리를_잡아_둔_채_죽어도_잠시_뒤_DB_기준으로_되돌아온다() {
        int event = env.createEvent(10);
        assertThat(register(event, 0, 1)).isEqualTo(Map.of("OK", 1));
        // 자리 9개를 잡은 서버가 DB에 쓰기 전에 죽은 상태: Redis만 0이고 DB에는 9자리가 남아 있다
        assertThat(env.redis.opsForValue().decrement("seats:" + event, 9)).isZero();

        sleep(SEAT_TTL_SEC * 1000 + 300);
        assertThat(register(event, 100, 12)).isEqualTo(Map.of("OK", 9, "SOLD_OUT", 3));
        assertFull(event, 10);
    }

    @Test
    void Redis가_끊겨도_DB만으로_신청을_받고_정원을_지킨다() {
        int event = env.createEvent(10);
        assertThat(register(event, 0, 1)).isEqualTo(Map.of("OK", 1));
        env.redisProxy.cut();
        assertThat(register(event, 100, 20)).isEqualTo(Map.of("OK", 9, "SOLD_OUT", 11));
        assertFull(event, 10);
    }

    @Test
    void DB가_멈춰도_행사_화면은_마지막_값으로_뜨고_돌아오면_새_값으로_바뀐다() {
        int event = env.createEvent(10);
        String path = "/api/events/" + event;
        assertThat(remaining(app.get(path))).isEqualTo(10);

        env.dbProxy.cut();
        sleep(2300); // Redis에 둔 값(2초)까지 만료된 뒤
        assertThat(together(10, i -> app.get(path))).allSatisfy(r -> {
            assertThat(r.status()).isEqualTo(200);
            assertThat(r.headers().firstValue("x-cache")).contains("STALE");
            assertThat(remaining(r)).isEqualTo(10);
        });
        env.dbProxy.restore();
        env.waitReady(app);

        assertThat(register(event, 0, 3)).isEqualTo(Map.of("OK", 3));
        until(() -> remaining(app.get(path)) == 7, 8000, "복구 뒤에도 예전 값을 보여 줌");
    }

    static int remaining(Reply r) {
        return r.body().get("event").get("remaining").asInt();
    }

    @Test
    void 취소_도중_DB_연결이_끊기면_취소가_없던_일이_되고_서버는_계속_일한다() throws SQLException {
        int event = env.createEvent(3);
        app.register(event, sid(1));
        CompletableFuture<Reply> cancel;
        try (Connection lock = env.dataSource.getConnection()) { // 행사 줄을 잠가 취소를 트랜잭션 도중에 세워 둔다
            lock.setAutoCommit(false);
            lock.createStatement().execute("SELECT 1 FROM events WHERE id = " + event + " FOR UPDATE");
            cancel = CompletableFuture.supplyAsync(() -> app.cancel(event, sid(1)));
            until(() -> env.db.sql("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")
                    .query(Integer.class).single() == 1, 5000, "취소가 잠금을 기다리지 않음");
            env.dbProxy.cut();
            assertThat(cancel.join().status()).isEqualTo(503);
            lock.rollback();
            lock.setAutoCommit(true);
        }
        env.dbProxy.restore();
        env.waitReady(app);
        assertThat(env.seats(event).taken()).isEqualTo(1);
        assertThat(app.cancel(event, sid(1)).result()).isEqualTo("OK");
        assertThat(env.seats(event).remaining()).isEqualTo(3);
    }

    @Test
    void 앱이_행사_줄을_잠근_채_멈추면_DB가_5초_뒤_잠금을_푼다() throws SQLException {
        int event = env.createEvent(1);
        Connection stuck = app.context.getBean(DataSource.class).getConnection(); // 앱이 쓰는 연결 설정 그대로
        stuck.setAutoCommit(false);
        stuck.createStatement().execute("SELECT 1 FROM events WHERE id = " + event + " FOR UPDATE");
        long started = System.nanoTime();
        env.db.sql("UPDATE events SET title = '풀림' WHERE id = :id").param("id", event).update(); // 잠금이 풀릴 때까지 기다린다
        assertThat((System.nanoTime() - started) / 1e9).isBetween(4.0, 8.0);
        assertThatThrownBy(stuck::close).isInstanceOf(SQLException.class); // DB가 이미 끊은 연결이다
    }

    @Test
    void 켜질_때_DB_연결을_미리_열어_두고_쉬어도_닫지_않는다() {
        env.startApp("PGAPPNAME=fresh", "DB_POOL=4");
        until(() -> freshConnections() == 4, 3000, "연결을 미리 열지 않음");
        sleep(11_000);
        assertThat(freshConnections()).isEqualTo(4);
    }

    static int freshConnections() {
        return env.db.sql("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'fresh'")
                .query(Integer.class).single();
    }
}
