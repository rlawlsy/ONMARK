package com.onmark.common;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** 행사가 하나도 없으면 예시 행사를 넣는다. */
@Component
@ConditionalOnBooleanProperty("onmark.seed-sample")
class SampleData implements ApplicationRunner {

    private final JdbcClient jdbc;

    SampleData(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        // 서버 여러 대가 동시에 떠도 한 번만 넣도록 잠근다. 잠금은 트랜잭션이 끝나면 풀린다.
        jdbc.sql("SELECT pg_advisory_xact_lock(42)").query((rs, n) -> n).single();
        jdbc.sql("""
                INSERT INTO events (title, capacity, remaining)
                SELECT v.title, v.seats, v.seats FROM (VALUES
                  (1, '체육대회 풋살 리그', 300), (2, '가을 축제 부스 운영', 120),
                  (3, '농촌봉사활동', 80), (4, '졸업생 멘토링 데이', 500)) AS v(n, title, seats)
                WHERE NOT EXISTS (SELECT 1 FROM events) ORDER BY v.n
                """).update();
    }
}
