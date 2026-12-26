package com.onmark;

import static com.onmark.support.Reply.tally;
import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.sleep;
import static com.onmark.support.TestEnv.together;
import static org.assertj.core.api.Assertions.assertThat;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;

/** 오픈 시각 전에는 신청을 받지 않고, 열리는 순간부터 받는지 본다. */
class OpeningTest {

    static TestEnv env;
    static App gateApp;
    static App dbOnly;

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(3);
        gateApp = env.startApp();
        dbOnly = env.startApp("REDIS_GATE=false", "CACHE_ENABLED=false");
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    @ParameterizedTest(name = "Redis 선차감 {0}")
    @ValueSource(booleans = {true, false})
    void 오픈_전에는_NOT_OPEN이고_열리면_바로_신청된다(boolean gate) {
        App app = gate ? gateApp : dbOnly;
        long opensAt = System.currentTimeMillis() + 2000;
        int event = env.createEvent(5, 0, 2000);

        List<Reply> early = together(20, i -> app.register(event, sid(i)));
        assertThat(tally(early)).isEqualTo(Map.of("NOT_OPEN", 20));
        assertThat(early.getFirst().status()).isEqualTo(403);
        assertThat(env.seats(event).taken()).isZero();

        sleep(opensAt - System.currentTimeMillis() + 200);
        List<Reply> open = together(20, i -> app.register(event, sid(i)));
        assertThat(tally(open)).isEqualTo(Map.of("OK", 5, "SOLD_OUT", 15));
    }

    @Test
    void 행사_목록에_오픈_시각이_들어_있다() {
        int event = env.createEvent(5, 0, 60_000);
        for (JsonNode e : dbOnly.get("/api/events").body().get("events")) {
            if (e.get("id").asInt() == event) {
                long opensAt = Instant.parse(e.get("opensAt").asString()).toEpochMilli();
                assertThat(opensAt - System.currentTimeMillis()).isBetween(55_000L, 65_000L);
                return;
            }
        }
        throw new AssertionError("목록에 행사가 없음");
    }
}
