package com.onmark.support;

import java.io.IOException;
import java.net.ConnectException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.Map;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.json.JsonMapper;

/** 시험용으로 띄운 서버 한 대. 안을 들여다보지 않고 HTTP로만 시험한다. */
public final class App {

    private static final HttpClient HTTP = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    private static final JsonMapper JSON = new JsonMapper();

    public final ConfigurableApplicationContext context;
    private final String base;

    App(ConfigurableApplicationContext context) {
        this.context = context;
        this.base = "http://127.0.0.1:" + context.getEnvironment().getRequiredProperty("local.server.port");
    }

    public Reply register(int eventId, String studentId) {
        return register(eventId, studentId, "1234");
    }

    public Reply register(int eventId, String studentId, String pin) {
        return student("/api/events/" + eventId + "/register", studentId, pin);
    }

    public Reply joinWaitlist(int eventId, String studentId) {
        return student("/api/events/" + eventId + "/wait", studentId, "1234");
    }

    public Reply cancel(int eventId, String studentId) {
        return cancel(eventId, studentId, "1234");
    }

    public Reply cancel(int eventId, String studentId, String pin) {
        return student("/api/events/" + eventId + "/cancel", studentId, pin);
    }

    public Reply mine(String studentId, String pin) {
        return student("/api/my", studentId, pin);
    }

    private Reply student(String path, String studentId, String pin) {
        return send("POST", path, Map.of("studentId", studentId, "pin", pin));
    }

    public Reply get(String path) {
        return send("GET", path, null);
    }

    /** 학생회 기능. path는 /api/admin 뒤의 주소다. body가 없으면 null. */
    public Reply admin(String method, String path, Object body) {
        return send(method, "/api/admin" + path, body, "X-Admin-Token", TestEnv.ADMIN_TOKEN);
    }

    public Reply send(String method, String path, Object body, String... headers) {
        HttpResponse<String> r = raw(method, path, body == null ? null : JSON.writeValueAsString(body), headers);
        return new Reply(r.statusCode(), JSON.readTree(r.body()), r.headers());
    }

    public HttpResponse<String> raw(String method, String path, String body, String... headers) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20))
                .method(method, body == null ? BodyPublishers.noBody() : BodyPublishers.ofString(body))
                .header("Content-Type", "application/json");
        for (int i = 0; i < headers.length; i += 2) {
            request.setHeader(headers[i], headers[i + 1]);
        }
        try {
            for (int attempt = 1; ; attempt++) {
                try {
                    return HTTP.send(request.build(), BodyHandlers.ofString());
                } catch (ConnectException e) {
                    // Windows는 서버가 받아 주기 전의 연결을 200개까지만 세워 두고 나머지는 바로 거절한다(accept-count를 키워도
                    // 같다. Linux는 거절하지 않는다). 서버에 닿지 않은 요청이라 다시 보내도 신청 결과는 바뀌지 않는다.
                    if (attempt == 3) {
                        throw e;
                    }
                    Thread.sleep(200);
                }
            }
        } catch (IOException | InterruptedException e) {
            throw new IllegalStateException(method + " " + path, e);
        }
    }

    /** DB와 Redis에 모두 붙어 있는지. */
    boolean isReady() {
        Reply r = get("/readyz");
        return r.status() == 200 && r.body().get("redis").asString().equals("ok");
    }
}
