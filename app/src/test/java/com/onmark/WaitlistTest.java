package com.onmark;

import static com.onmark.support.Reply.tally;
import static com.onmark.support.TestEnv.sid;
import static com.onmark.support.TestEnv.sleep;
import static com.onmark.support.TestEnv.together;
import static com.onmark.support.TestEnv.until;
import static org.assertj.core.api.Assertions.assertThat;

import com.onmark.support.App;
import com.onmark.support.Reply;
import com.onmark.support.TestEnv;
import com.onmark.support.TestEnv.Seats;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CompletableFuture;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;

/** 대기 순번: 자리가 나면 먼저 줄 선 사람부터 확정되고, 신청·취소가 겹쳐도 자리 수가 맞는지 본다. */
class WaitlistTest {

    static TestEnv env;
    static App a;
    static App b; // Redis 선차감을 거치지 않는 서버

    @BeforeAll
    static void start() throws Exception {
        env = new TestEnv(7);
        a = env.startApp("PIN_MAX_FAILS=100000");
        b = env.startApp("PIN_MAX_FAILS=100000", "REDIS_GATE=false");
    }

    @AfterAll
    static void stop() throws Exception {
        env.close();
    }

    static App app(int i) {
        return i % 2 == 0 ? a : b;
    }

    static List<String> confirmed(int event) {
        return env.db.sql("SELECT student_id FROM registrations WHERE event_id = :id ORDER BY id").param("id", event).query(String.class).list();
    }

    static List<String> waiting(int event) {
        return env.db.sql("SELECT student_id FROM waitlist WHERE event_id = :id ORDER BY id").param("id", event).query(String.class).list();
    }

    /** 남은 자리 + 신청자 = 정원, 대기자가 있으면 남은 자리는 0, 번호표는 겹치지 않는다. */
    static Seats checkSeats(int event) {
        Seats s = env.seats(event);
        assertThat(s.remaining() + s.taken()).as(s.toString()).isEqualTo(s.capacity());
        assertThat(s.waiting() == 0 || s.remaining() == 0).as(s.toString()).isTrue();
        assertThat(s.tickets()).as(s.toString()).isEqualTo(s.taken());
        return s;
    }

    static void assertBody(Reply reply, String json) {
        assertThat(reply.body().toString()).isEqualTo(json);
    }

    @Test
    void 취소가_나오면_맨_앞_사람이_새_번호로_확정된다() {
        int event = env.createEvent(1, 2);
        assertBody(a.register(event, sid(501)), "{\"result\":\"OK\",\"ticketNo\":1}");
        assertBody(a.joinWaitlist(event, sid(502)), "{\"result\":\"WAITING\",\"position\":1}");
        assertBody(b.joinWaitlist(event, sid(503)), "{\"result\":\"WAITING\",\"position\":2}");
        assertThat(a.joinWaitlist(event, sid(504)).result()).isEqualTo("WAIT_FULL");
        assertThat(b.joinWaitlist(event, sid(504)).result()).isEqualTo("WAIT_FULL");

        a.cancel(event, sid(501));

        JsonNode two = a.mine(sid(502), "1234").body().get("registrations").get(0);
        assertThat(two.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(two.get("ticketNo").asInt()).isEqualTo(2);
        JsonNode three = a.mine(sid(503), "1234").body().get("registrations").get(0);
        assertThat(three.get("status").asString()).isEqualTo("WAITING");
        assertThat(three.get("position").asInt()).isEqualTo(1);
        // 대기 자리가 하나 비었으니 다시 줄을 설 수 있고, 신청은 여전히 매진이다
        assertBody(a.joinWaitlist(event, sid(504)), "{\"result\":\"WAITING\",\"position\":2}");
        assertThat(a.register(event, sid(505)).result()).isEqualTo("SOLD_OUT");
        checkSeats(event);
    }

    @Test
    void 이미_신청했거나_줄을_선_사람은_다시_설_수_없고_대기도_취소할_수_있다() {
        int event = env.createEvent(1, 5);
        a.register(event, sid(11));
        assertThat(a.joinWaitlist(event, sid(11)).result()).isEqualTo("DUPLICATE");
        a.joinWaitlist(event, sid(12));
        assertThat(a.joinWaitlist(event, sid(12)).result()).isEqualTo("ALREADY_WAITING");
        assertThat(a.cancel(event, sid(12), "9999").result()).isEqualTo("WRONG_PIN");
        assertThat(a.cancel(event, sid(12)).result()).isEqualTo("OK");
        assertThat(waiting(event)).isEmpty();
        assertThat(checkSeats(event).taken()).isEqualTo(1);
    }

    @Test
    void 자리가_남아_있을_때_대기를_누르면_바로_신청된다() {
        for (App app : List.of(a, b)) {
            int event = env.createEvent(1, 1);
            assertBody(app.joinWaitlist(event, sid(1)), "{\"result\":\"OK\",\"ticketNo\":1}");
            assertThat(app.register(event, sid(2)).result()).isEqualTo("SOLD_OUT");
            checkSeats(event);
        }
    }

    @Test
    void 동시에_100명이_줄을_서도_정한_인원만_서고_순번이_겹치지_않는다() {
        int event = env.createEvent(1, 30);
        a.register(event, sid(0));
        List<Reply> replies = together(100, i -> app(i).joinWaitlist(event, sid(1 + i)));
        assertThat(tally(replies)).isEqualTo(Map.of("WAITING", 30, "WAIT_FULL", 70));
        assertThat(replies.stream().filter(r -> r.body().has("position")).map(r -> r.body().get("position").asInt()))
                .containsExactlyInAnyOrderElementsOf(IntStream.rangeClosed(1, 30).boxed().toList());
    }

    @Test
    void 동시에_10명이_취소하면_앞에서부터_10명이_확정된다() {
        int event = env.createEvent(10, 20);
        together(10, i -> a.register(event, sid(i)));
        for (int i = 0; i < 15; i++) {
            a.joinWaitlist(event, sid(100 + i));
        }
        together(10, i -> app(i).cancel(event, sid(i)));
        assertThat(confirmed(event)).isEqualTo(IntStream.range(100, 110).mapToObj(TestEnv::sid).toList());
        assertThat(waiting(event)).isEqualTo(IntStream.range(110, 115).mapToObj(TestEnv::sid).toList());
        assertThat(checkSeats(event).remaining()).isZero();
    }

    /** 무엇을 누가 할지는 무작위로 정하되, 실패하면 똑같이 다시 만들 수 있게 씨앗 번호를 고정한다. */
    @ParameterizedTest(name = "씨앗 {0}")
    @ValueSource(ints = {1, 2, 3, 4, 5})
    void 신청_대기_취소_정원_변경이_뒤섞여도_규칙이_지켜진다(int seed) {
        int event = env.createEvent(8, 10);
        String opensAt = Instant.now().minusSeconds(1).toString();
        List<String> actions = new ArrayList<>(Collections.nCopies(80, "신청"));
        actions.addAll(Collections.nCopies(80, "대기"));
        actions.addAll(Collections.nCopies(74, "취소"));
        actions.addAll(Collections.nCopies(6, "정원"));
        Random random = new Random(seed);
        Collections.shuffle(actions, random);
        int[] who = random.ints(actions.size(), 0, 30).toArray();

        List<Reply> replies = together(actions.size(), i -> switch (actions.get(i)) {
            case "신청" -> app(i).register(event, sid(who[i]));
            case "대기" -> app(i).joinWaitlist(event, sid(who[i]));
            case "취소" -> app(i).cancel(event, sid(who[i]));
            default -> app(i).admin("PUT", "/events/" + event,
                    Map.of("title", "섞기", "capacity", 8 + who[i] % 5, "waitLimit", 10, "opensAt", opensAt));
        });

        assertThat(replies).allMatch(r -> r.status() < 500);
        // 한 종류라도 성공이 없으면 섞인 것이 아니다
        for (String action : List.of("신청", "취소", "정원")) {
            assertThat(IntStream.range(0, actions.size()).filter(i -> actions.get(i).equals(action) && replies.get(i).status() < 300))
                    .as(action + " 성공").isNotEmpty();
        }
        checkSeats(event);
    }

    @Test
    void 마지막_자리가_저장되는_중에_대기를_눌러도_대기_자리를_모두_쓴다() throws SQLException {
        int event = env.createEvent(1, 3);
        CompletableFuture<Reply> last;
        CompletableFuture<List<Reply>> waits;
        try (Connection lock = env.dataSource.getConnection()) { // 행사 줄을 잠가 DB 저장이 밀린 상태를 만든다
            lock.setAutoCommit(false);
            lock.createStatement().execute("SELECT 1 FROM events WHERE id = " + event + " FOR UPDATE");
            last = CompletableFuture.supplyAsync(() -> a.register(event, sid(1)));
            until(() -> "0".equals(env.redis.opsForValue().get("seats:" + event)), 5000, "자리가 잡히지 않음");
            assertThat(a.register(event, sid(2)).result()).isEqualTo("SOLD_OUT"); // DB에는 아직 한 자리가 남아 있다
            waits = CompletableFuture.supplyAsync(() -> together(3, i -> a.joinWaitlist(event, sid(2 + i))));
            sleep(300);
            lock.commit();
            lock.setAutoCommit(true);
        }
        assertThat(last.join().result()).isEqualTo("OK");
        assertThat(tally(waits.join())).isEqualTo(Map.of("WAITING", 3));
        assertThat(a.joinWaitlist(event, sid(5)).result()).isEqualTo("WAIT_FULL");
        checkSeats(event);
    }
}
