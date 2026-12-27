package com.onmark;

import static org.assertj.core.api.Assertions.assertThat;

import com.onmark.support.App;
import com.onmark.support.TestEnv;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URI;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentSkipListSet;
import org.junit.jupiter.api.Test;

/** 켜진 직후 연습 요청을 보내는 동안에는 손님을 받지 않고, 연습이 데이터를 남기지 않는지 본다. */
class WarmupTest {

    @Test
    void 몸을_푸는_동안_healthz는_503이고_끝나면_200이며_DB에는_아무것도_남지_않는다() throws Exception {
        try (TestEnv env = new TestEnv(6)) {
            int port;
            try (ServerSocket free = new ServerSocket(0)) {
                port = free.getLocalPort();
            }
            CompletableFuture<App> starting = CompletableFuture.supplyAsync(() -> env.startApp("WARMUP_SEC=2", "PORT=" + port));
            Set<Integer> seen = new ConcurrentSkipListSet<>();
            while (!starting.isDone()) {
                health(port, seen);
                TestEnv.sleep(50);
            }
            App app = starting.join();

            assertThat(seen).contains(503);
            assertThat(app.get("/healthz").status()).isEqualTo(200);
            assertThat(env.db.sql("""
                    SELECT (SELECT count(*) FROM registrations) + (SELECT count(*) FROM waitlist)
                      + (SELECT count(*) FROM pin_attempts) + (SELECT count(*) FROM events)
                    """).query(Integer.class).single()).isZero();
        }
    }

    private static void health(int port, Set<Integer> seen) {
        try {
            HttpURLConnection connection = (HttpURLConnection) URI.create("http://127.0.0.1:" + port + "/healthz").toURL().openConnection();
            connection.setReadTimeout(1000);
            seen.add(connection.getResponseCode());
        } catch (IOException e) {
            // 아직 열리지 않았다
        }
    }
}
