package com.onmark;

import static com.onmark.support.Reply.tally;
import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.sleep;
import static com.onmark.support.TestEnv.together;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import com.onmark.support.TestEnv.Seats;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 내 신청 확인·취소, 비밀번호 대입 막기, 학생회 기능과 응답 형식을 본다. */
class AccountTest {

    static final int PIN_WINDOW_SEC = 3;
    static TestEnv env;
    static App app;
    static App loose; // 취소가 몰리는 시험에서 비밀번호 횟수 제한에 걸리지 않게 한 서버

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(4);
        app = env.startApp("PIN_WINDOW_SEC=" + PIN_WINDOW_SEC, "CACHE_ENABLED=false");
        loose = env.startApp("PIN_MAX_FAILS=100000");
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    @Test
    void 비밀번호가_맞는_신청만_보이고_비밀번호는_그대로_저장되지_않는다() {
        int first = env.createEvent(5);
        int second = env.createEvent(5);
        app.register(first, sid(1), "1111");
        app.register(second, sid(1), "2222");

        JsonNode mine = app.mine(sid(1), "1111").body().get("registrations");

        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).get("eventId").asInt()).isEqualTo(first);
        assertThat(mine.get(0).propertyNames()).containsExactlyInAnyOrder(
                "createdAt", "eventId", "heldAt", "place", "position", "status", "ticketNo", "title");
        assertThat(app.mine(sid(1), "9999").body().toString()).isEqualTo("{\"result\":\"WRONG_PIN\"}");
        assertThat(env.db.sql("SELECT pin_hash FROM registrations WHERE student_id = :id").param("id", sid(1))
                .query(String.class).list()).hasSize(2).allMatch(hash -> hash.matches("[0-9a-f]{64}"));
    }

    @Test
    void 취소하면_다음_사람이_신청할_수_있고_비밀번호가_틀리면_취소되지_않는다() {
        int event = env.createEvent(1);
        assertThat(app.register(event, sid(2), "1111").status()).isEqualTo(201);
        assertThat(app.register(event, sid(3)).result()).isEqualTo("SOLD_OUT");
        assertThat(app.cancel(event, sid(2), "9999").result()).isEqualTo("WRONG_PIN");
        assertThat(env.seats(event).taken()).isEqualTo(1);

        assertThat(app.cancel(event, sid(2), "1111").result()).isEqualTo("OK");
        assertThat(app.register(event, sid(3)).status()).isEqualTo(201);
        assertThat(env.seats(event).remaining()).isZero();
    }

    @Test
    void 취소를_동시에_10번_보내도_자리는_하나만_늘어난다() {
        int event = env.createEvent(5);
        loose.register(event, sid(4));
        together(10, i -> loose.cancel(event, sid(4)));
        assertThat(env.seats(event).remaining()).isEqualTo(5);
        assertThat(env.seats(event).taken()).isZero();
    }

    @Test
    void 같은_학번의_신청과_취소가_뒤섞여도_자리_수가_맞는다() {
        int event = env.createEvent(20);
        List<Reply> replies = together(120, i -> i % 2 == 0
                ? loose.register(event, sid(10 + i % 3)) : loose.cancel(event, sid(10 + i % 3)));
        assertThat(replies).allMatch(r -> r.status() < 500);
        Seats seats = env.seats(event);
        assertThat(seats.remaining() + seats.taken()).isEqualTo(20);
    }

    @Test
    void 비밀번호를_한꺼번에_50개_넣어도_5번까지만_확인하고_시간이_지나면_풀린다() {
        int event = env.createEvent(5);
        app.register(event, sid(5), "7777");
        List<Reply> guesses = together(50, i -> app.cancel(event, sid(5), String.valueOf(1000 + i)));
        assertThat(tally(guesses)).isEqualTo(Map.of("WRONG_PIN", 5, "LOCKED", 45));

        Reply locked = app.cancel(event, sid(5), "7777");
        assertThat(locked.status()).isEqualTo(429);
        assertThat(locked.body().get("retryAfterSec").asInt()).isBetween(1, PIN_WINDOW_SEC);

        sleep(PIN_WINDOW_SEC * 1000 + 200);
        assertThat(app.cancel(event, sid(5), "7777").result()).isEqualTo("OK");
    }

    @Test
    void 아는_비밀번호를_중간에_넣어도_틀린_횟수는_지워지지_않는다() {
        int event = env.createEvent(5);
        app.register(event, sid(6), "7777");
        List<String> seen = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            seen.add(app.mine(sid(6), String.valueOf(1000 + i)).result());
            app.mine(sid(6), "7777");
        }
        assertThat(seen).containsExactly("WRONG_PIN", "WRONG_PIN", "WRONG_PIN", "WRONG_PIN", "WRONG_PIN", "LOCKED", "LOCKED");
    }

    @Test
    void 학생회_기능은_토큰이_맞지_않으면_401() {
        for (String[] target : new String[][] {{"GET", ""}, {"POST", ""}, {"PUT", "/1"}, {"DELETE", "/1"}, {"POST", "/1/close"},
                {"GET", "/1/live"}, {"GET", "/1/registrations"}}) {
            String path = "/api/admin/events" + target[1];
            assertThat(app.send(target[0], path, null).status()).as(path).isEqualTo(401);
            assertThat(app.send(target[0], path, null, "X-Admin-Token", "wrong-toke").status()).as(path).isEqualTo(401);
        }
        assertThat(app.send("POST", "/admin/reset", null).status()).isEqualTo(401);
    }

    @Test
    void 행사를_만들면_목록에_바로_보이고_명단은_신청한_순서대로_나온다() {
        loose.get("/api/events"); // 목록 캐시를 채워 둔다
        Reply made = loose.admin("POST", "/events", Map.of("title", " 겨울 엠티 ", "capacity", 3, "opensAt", Instant.now().minusSeconds(1).toString()));
        assertThat(made.status()).isEqualTo(201);
        int id = made.body().get("event").get("id").asInt();
        List<String> titles = StreamSupport.stream(loose.get("/api/events").body().get("events").spliterator(), false)
                .filter(e -> e.get("id").asInt() == id).map(e -> e.get("title").asString()).toList();
        assertThat(titles).containsExactly("겨울 엠티");

        loose.register(id, sid(32));
        loose.register(id, sid(31));
        JsonNode list = loose.admin("GET", "/events/" + id + "/registrations", null).body().get("registrations");
        assertThat(list.valueStream().map(r -> r.get("studentId").asString())).containsExactly(sid(32), sid(31));
        assertThat(loose.admin("GET", "/events/999999/registrations", null).status()).isEqualTo(404);
    }

    @Test
    void 행사_입력이_잘못되면_400() {
        Map<String, Object> wrong = new HashMap<>();
        for (Object[] bad : new Object[][] {{"title", " "}, {"title", "ㄱ".repeat(61)}, {"capacity", 0}, {"capacity", 1.5},
                {"capacity", "10"}, {"opensAt", "내일"}, {"opensAt", null}}) {
            wrong.putAll(Map.of("title", "행사", "capacity", 10, "opensAt", Instant.now().toString()));
            wrong.put((String) bad[0], bad[1]);
            assertThat(app.admin("POST", "/events", wrong).status()).as(bad[0] + "=" + bad[1]).isEqualTo(400);
        }
    }

    @Test
    void 깨진_JSON은_400이고_JSON이라고_적지_않으면_415() {
        assertThat(app.raw("POST", "/api/my", "{").statusCode()).isEqualTo(400);
        assertThat(app.raw("POST", "/api/my", "x".repeat(10_001)).statusCode()).isEqualTo(413);
        Map<String, Object> body = Map.of("studentId", sid(1), "pin", "1234");
        assertThat(app.send("POST", "/api/my", body, "Content-Type", "text/plain").status()).isEqualTo(415);
    }

    @Test
    void 화면_폴더_밖의_파일은_주지_않는다() {
        for (String path : List.of("/build.gradle", "/..%2fbuild.gradle", "/assets/..%2f..%2fbuild.gradle")) {
            HttpResponse<String> r = app.raw("GET", path, null);
            assertThat(r.statusCode()).as(path).isIn(400, 404); // "..%2f"는 Tomcat이 먼저 400으로 거절한다
            assertThat(r.body()).doesNotContain("spring-boot");
        }
    }

    @Test
    void PIN_SECRET이_없으면_서버가_켜지지_않는다() {
        assertThatThrownBy(() -> env.startApp("PIN_SECRET=")).hasRootCauseMessage("PIN_SECRET(16자 이상)이 필요합니다");
    }

    @Test
    void 응답에_길이를_적어_CloudFront가_압축할_수_있게_하고_HEAD에는_내용_없이_답한다() {
        HttpResponse<String> get = app.raw("GET", "/api/events", null);
        assertThat(get.headers().firstValueAsLong("content-length").orElseThrow())
                .isEqualTo(get.body().getBytes(StandardCharsets.UTF_8).length);
        HttpResponse<String> head = app.raw("HEAD", "/healthz", null);
        assertThat(head.statusCode()).isEqualTo(200);
        assertThat(head.headers().firstValueAsLong("content-length").orElseThrow()).isPositive();
        assertThat(head.body()).isEmpty();
    }
}
