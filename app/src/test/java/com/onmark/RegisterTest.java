package com.onmark;

import static com.onmark.support.Reply.tally;
import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.together;
import static org.assertj.core.api.Assertions.assertThat;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** 신청의 기본 규칙과, 서버 두 대에 한꺼번에 몰릴 때 정원이 정확한지 본다. */
class RegisterTest {

    static TestEnv env;
    static App a;
    static App b;
    static App dbOnly;

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(1);
        a = env.startApp();
        b = env.startApp();
        dbOnly = env.startApp("REDIS_GATE=false", "CACHE_ENABLED=false");
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    @Test
    void 같은_학번으로_또_신청하면_DUPLICATE이고_자리는_한_번만_준다() {
        int event = env.createEvent(10);
        assertThat(a.register(event, sid(1)).status()).isEqualTo(201);

        Reply again = b.register(event, sid(1));

        assertThat(again.status()).isEqualTo(409);
        assertThat(again.result()).isEqualTo("DUPLICATE");
        assertSeats(event, 9, 1);
    }

    @Test
    void 학번이_숫자_8자리_비밀번호가_숫자_4자리가_아니면_400() {
        int event = env.createEvent(10);
        for (String bad : List.of("", "1234567", "123456789", "abcdefgh")) {
            assertThat(a.register(event, bad).status()).as(bad).isEqualTo(400);
        }
        for (String bad : List.of("", "123", "12345", "abcd")) {
            assertThat(a.register(event, sid(1), bad).status()).as(bad).isEqualTo(400);
        }
        assertSeats(event, 10, 0);
    }

    @ParameterizedTest(name = "Redis 선차감 {0}")
    @ValueSource(booleans = {true, false})
    void 없는_행사는_404(boolean gate) {
        Reply r = (gate ? a : dbOnly).register(999_999, sid(1));
        assertThat(r.status()).isEqualTo(404);
        assertThat(r.result()).isEqualTo("NOT_FOUND");
    }

    @ParameterizedTest(name = "Redis 선차감 {0}")
    @ValueSource(booleans = {true, false})
    void 정원_50에_300명이_동시에_신청하면_정확히_50명만_성공한다(boolean gate) {
        int event = env.createEvent(50);
        List<App> apps = gate ? List.of(a, b) : List.of(dbOnly);

        List<Reply> replies = together(300, i -> apps.get(i % apps.size()).register(event, sid(i)));

        assertThat(tally(replies)).isEqualTo(Map.of("OK", 50, "SOLD_OUT", 250));
        assertSeats(event, 0, 50);
    }

    @Test
    void 같은_학번이_동시에_20번_신청해도_자리는_하나만_준다() {
        int event = env.createEvent(30);
        List<Reply> same = together(20, i -> (i % 2 == 0 ? a : b).register(event, sid(7)));
        assertThat(tally(same)).isEqualTo(Map.of("OK", 1, "DUPLICATE", 19));
        assertSeats(event, 29, 1);

        // 중복으로 돌려놓은 자리가 실제로 다시 팔리는지 확인한다
        List<Reply> rest = together(40, i -> a.register(event, sid(100 + i)));
        assertThat(tally(rest)).isEqualTo(Map.of("OK", 29, "SOLD_OUT", 11));
    }

    private static void assertSeats(int event, int remaining, int taken) {
        TestEnv.Seats seats = env.seats(event);
        assertThat(List.of(seats.remaining(), seats.taken())).as("남은 자리, 신청자").isEqualTo(List.of(remaining, taken));
    }
}
