package com.onmark.event;

import com.onmark.common.NotFoundException;
import com.onmark.stats.LiveStats;
import com.onmark.stats.LiveStats.Live;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.stereotype.Service;

/** 오픈 상황판. DB가 멈춰도 떠야 하므로 행사 정보는 1.5초만 기다린다. */
@Service
class EventMonitor {

    private static final long DB_WAIT_MS = 1500;

    /** dbOk가 false면 event는 null이다. */
    record Snapshot(boolean dbOk, EventView event, Live live) {
    }

    private final EventRepository events;
    private final LiveStats stats;
    private final AsyncTaskExecutor executor;

    EventMonitor(EventRepository events, LiveStats stats, AsyncTaskExecutor applicationTaskExecutor) {
        this.events = events;
        this.stats = stats;
        this.executor = applicationTaskExecutor;
    }

    Snapshot look(int id) {
        // DB는 다른 스레드에 맡기고, 그동안 Redis의 집계를 읽는다.
        CompletableFuture<Optional<EventView>> db =
                CompletableFuture.supplyAsync(() -> events.findView(id), executor).orTimeout(DB_WAIT_MS, TimeUnit.MILLISECONDS);
        Live live = stats.live(id);
        try {
            EventView event = db.join().orElseThrow(() -> new NotFoundException("없는 행사입니다"));
            return new Snapshot(true, event, live);
        } catch (CompletionException e) { // DB 오류나 시간 초과
            return new Snapshot(false, null, live);
        }
    }
}
