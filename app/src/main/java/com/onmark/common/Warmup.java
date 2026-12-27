package com.onmark.common;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * 손님을 받기 전에 자기 자신에게 연습 요청을 보낸다. Java는 처음 쓰는 코드를 읽고 기계어로 바꾸느라 막 켠 직후가 느리다.
 * 끝날 때까지 /healthz가 503이라 로드밸런서가 요청을 보내지 않는다.
 *
 * <p>없는 행사(0번)에 신청하므로 DB에는 아무것도 남지 않는다.
 */
@Component
public class Warmup {

    /** HTTP로는 닿지 않는 길의 연습. 데이터를 바꾸면 안 된다. */
    public interface Practice {
        void run();
    }

    private static final Logger log = LoggerFactory.getLogger(Warmup.class);
    private static final int PEOPLE = 10; // 동시에 보내는 수
    private static final String STUDENT = "{\"studentId\":\"00000000\",\"pin\":\"0000\"}";

    private final List<Practice> practices;
    private final long millis;
    private volatile boolean done;

    Warmup(OnmarkProperties props, List<Practice> practices) {
        this.practices = practices;
        this.millis = props.warmupSec() * 1000L;
        this.done = millis == 0;
    }

    boolean isDone() {
        return done;
    }

    /** 켜지는 일이 모두 끝나면 Spring이 부른다. DB나 Redis가 멈춰 있어도 정한 시간이 지나면 손님을 받는다. */
    @EventListener
    void run(ApplicationReadyEvent event) {
        if (done || !(event.getApplicationContext() instanceof ServletWebServerApplicationContext context)) {
            return;
        }
        String base = "http://127.0.0.1:" + context.getWebServer().getPort();
        long end = System.currentTimeMillis() + millis;
        try (HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
                ExecutorService people = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < PEOPLE; i++) {
                people.submit(() -> practice(http, base, end));
            }
        } finally {
            done = true;
        }
        log.info("warmed_up");
    }

    private void practice(HttpClient http, String base, long end) {
        List<HttpRequest> requests = List.of(
                post(base + "/api/events/0/register"), post(base + "/api/events/0/wait"),
                request(base + "/api/events").build(), request(base + "/api/events/0").build(), request(base + "/").build());
        while (System.currentTimeMillis() < end) {
            try {
                for (HttpRequest request : requests) {
                    http.send(request, BodyHandlers.discarding());
                }
                practices.forEach(Practice::run);
            } catch (Exception e) {
                return; // 연습이 안 되면 그냥 손님을 받는다
            }
        }
    }

    private static HttpRequest post(String url) {
        return request(url).header("Content-Type", "application/json").POST(BodyPublishers.ofString(STUDENT)).build();
    }

    private static HttpRequest.Builder request(String url) {
        return HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(5));
    }
}
