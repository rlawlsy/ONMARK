package com.onmark.registration;

import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 신청을 저장하러 가는 사람을 온 순서대로 DB 연결 수만큼만 들여보낸다.
 *
 * <p>연결 풀(Hikari)은 기다린 순서를 지키지 않는다. 오픈 직후처럼 몰리면 늦게 온 사람이 먼저 연결을 받고,
 * 밀린 몇 명은 3초를 넘겨 503을 받는다.
 */
@Component
class SaveQueue {

    private final Semaphore turns;
    private final long waitMs;

    SaveQueue(@Value("${spring.datasource.hikari.maximum-pool-size}") int connections,
            @Value("${spring.datasource.hikari.connection-timeout}") long waitMs) {
        this.turns = new Semaphore(connections, true); // true: 온 순서대로
        this.waitMs = waitMs;
    }

    <T> T inOrder(Supplier<T> save) {
        waitForTurn();
        try {
            return save.get();
        } finally {
            turns.release();
        }
    }

    private void waitForTurn() {
        try {
            if (!turns.tryAcquire(waitMs, TimeUnit.MILLISECONDS)) {
                throw new IllegalStateException("저장 차례가 " + waitMs + "ms 안에 오지 않음");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("저장 차례를 기다리다 중단됨", e);
        }
    }
}
