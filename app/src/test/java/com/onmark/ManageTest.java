package com.onmark;

import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.together;
import static com.onmark.support.TestEnv.until;
import static org.assertj.core.api.Assertions.assertThat;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 행사 수정·마감·삭제와 오픈 상황판을 본다. */
class ManageTest {

    static TestEnv env;
    static App a;
    static App b;

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(5);
        a = env.startApp("APP_VERSION=v-test", "DB_CONNECT_TIMEOUT_MS=3000"); // DB를 끊는 시험에 쓴다. 운영과 같은 3초
        b = env.startApp("APP_VERSION=v-test");
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    /** 기본 행사 내용에 바꿀 것만 덧붙인다: form("title", "겨울 엠티") */
    static Map<String, Object> form(Object... changes) {
        Map<String, Object> form = new HashMap<>(Map.of("title", "엠티", "capacity", 5, "opensAt", Instant.now().minusSeconds(1).toString()));
        for (int i = 0; i < changes.length; i += 2) {
            form.put((String) changes[i], changes[i + 1]);
        }
        return form;
    }

    static int make(Object... changes) {
        return a.admin("POST", "/events", form(changes)).body().get("event").get("id").asInt();
    }

    static Reply update(int event, Object... changes) {
        return a.admin("PUT", "/events/" + event, form(changes));
    }

    @Test
    void 행사를_고치면_다른_서버에서도_바로_바뀐다() {
        String heldAt = "2027-01-10T09:00:00.000Z";
        int event = make("place", "가평", "description", "1박 2일", "heldAt", heldAt, "waitLimit", 3);
        JsonNode before = b.get("/api/events/" + event).body().get("event");
        assertThat(before.get("place").asString()).isEqualTo("가평");
        assertThat(before.get("description").asString()).isEqualTo("1박 2일");
        assertThat(before.get("heldAt").asString()).isEqualTo(heldAt);
        assertThat(before.get("waitLimit").asInt()).isEqualTo(3);

        assertThat(update(event, "title", "겨울 엠티", "place", "양평").status()).isEqualTo(200);

        JsonNode after = b.get("/api/events/" + event).body().get("event");
        assertThat(after.get("title").asString()).isEqualTo("겨울 엠티");
        assertThat(after.get("place").asString()).isEqualTo("양평");
        assertThat(after.get("heldAt").isNull()).isTrue();
        assertThat(b.get("/api/events").body().get("events").get(0).has("description")).isFalse(); // 목록에는 긴 설명을 넣지 않는다
        assertThat(a.get("/api/events/999999").status()).isEqualTo(404);
    }

    @Test
    void 정원은_신청한_사람보다_줄일_수_없고_늘리면_대기자부터_확정된다() {
        int event = make("capacity", 3, "waitLimit", 5);
        for (int i = 0; i < 3; i++) {
            a.register(event, sid(i));
        }
        a.joinWaitlist(event, sid(10));
        a.joinWaitlist(event, sid(11));

        Reply less = update(event, "capacity", 2);
        assertThat(less.status()).isEqualTo(409);
        assertThat(less.body().get("error").asString()).isEqualTo("이미 3명이 신청해 정원을 그보다 줄일 수 없습니다");

        JsonNode more = update(event, "capacity", 6, "waitLimit", 5).body().get("event");
        assertThat(more.get("remaining").asInt()).isEqualTo(1);
        assertThat(more.get("waiting").asInt()).isZero();
        JsonNode list = a.admin("GET", "/events/" + event + "/registrations", null).body().get("registrations");
        assertThat(list.valueStream().map(r -> r.get("ticketNo").asInt() + " " + r.get("studentId").asString()))
                .containsExactly("1 " + sid(0), "2 " + sid(1), "3 " + sid(2), "4 " + sid(10), "5 " + sid(11));
        assertThat(b.register(event, sid(20)).status()).isEqualTo(201);
        assertThat(b.register(event, sid(21)).result()).isEqualTo("SOLD_OUT");
    }

    @Test
    void 마감하면_신청과_대기를_받지_않고_다시_열_수_있다() {
        int event = make("waitLimit", 5);
        a.register(event, sid(1));
        Reply closed = a.admin("POST", "/events/" + event + "/close", Map.of("closed", true));
        assertThat(closed.body().get("event").get("closedAt").isNull()).isFalse();
        for (App app : List.of(a, b)) {
            assertThat(app.register(event, sid(2)).result()).isEqualTo("CLOSED");
            assertThat(app.joinWaitlist(event, sid(2)).result()).isEqualTo("CLOSED");
        }
        assertThat(a.cancel(event, sid(1)).result()).isEqualTo("OK");

        a.admin("POST", "/events/" + event + "/close", Map.of("closed", false));
        assertThat(b.register(event, sid(2)).status()).isEqualTo(201);
    }

    @Test
    void 신청자가_없는_행사만_지울_수_있다() {
        int event = make();
        a.register(event, sid(1));
        assertThat(a.admin("DELETE", "/events/" + event, null).status()).isEqualTo(409);
        a.cancel(event, sid(1));
        assertThat(a.admin("DELETE", "/events/" + event, null).status()).isEqualTo(200);
        assertThat(a.admin("DELETE", "/events/" + event, null).status()).isEqualTo(404);
        assertThat(b.register(event, sid(2)).result()).isEqualTo("NOT_FOUND");
    }

    static JsonNode live(int event) {
        Reply r = a.admin("GET", "/events/" + event + "/live", null);
        assertThat(r.status()).isEqualTo(200);
        return r.body();
    }

    static int sum(JsonNode live, String kind) {
        return live.get("seconds").valueStream().mapToInt(s -> s.get(kind).asInt()).sum();
    }

    static List<String> alive(JsonNode live) {
        return live.get("servers").valueStream().map(s -> s.get("id").asString() + " " + s.get("alive").asBoolean()).toList();
    }

    @Test
    void 상황판은_두_서버의_결과를_합쳐_보여_주고_서버가_멈추면_알린다() {
        App c = env.startApp("APP_VERSION=v-test"); // 이 시험에서 멈출 서버
        int event = make("capacity", 4);
        together(10, i -> (i % 2 == 0 ? a : b).register(event, sid(i)));

        until(() -> sum(live(event), "ok") == 4 && sum(live(event), "full") == 6, 8000, "집계가 맞지 않음");
        JsonNode before = live(event);
        assertThat(before.get("seconds")).hasSize(60);
        assertThat(before.get("shared").asBoolean()).isTrue();
        assertThat(before.get("event").get("remaining").asInt()).isZero();
        assertThat(before.get("servers").valueStream().map(s -> s.get("version").asString())).containsOnly("v-test");
        assertThat(alive(before)).containsExactly("app-1 true", "app-2 true", "app-3 true");

        c.context.close();
        until(() -> alive(live(event)).equals(List.of("app-1 true", "app-2 true", "app-3 false")), 8000, "멈춘 서버를 알아채지 못함");
    }

    @Test
    void DB가_끊겨도_상황판은_뜨고_실패한_신청을_오류로_센다() {
        int event = make();
        env.dbProxy.cut();
        try {
            assertThat(a.register(event, sid(1)).status()).isEqualTo(503);
            until(() -> !live(event).get("dbOk").asBoolean() && sum(live(event), "fail") > 0, 8000, "상황판이 DB 장애를 보여 주지 않음");
        } finally {
            env.dbProxy.restore();
        }
        until(() -> live(event).get("dbOk").asBoolean(), 8000, "DB 복구를 알아채지 못함");
        env.waitReady(b);
    }

    @Test
    void Redis가_끊기면_상황판은_그_서버가_센_것만_보여_준다() {
        env.redisProxy.cut();
        try {
            int event = env.createEvent(2);
            until(() -> !live(event).get("shared").asBoolean(), 8000, "Redis 장애를 알아채지 못함");
            for (int i = 0; i < 3; i++) {
                a.register(event, sid(i));
            }
            until(() -> sum(live(event), "ok") == 2 && sum(live(event), "full") == 1, 8000, "집계가 맞지 않음");
            assertThat(live(event).get("servers")).hasSize(1);
        } finally {
            env.redisProxy.restore();
        }
        env.waitReady(a);
        env.waitReady(b);
    }
}
