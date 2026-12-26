package com.onmark.event;

import com.onmark.common.OnmarkProperties;
import com.onmark.event.EventCache.Cached;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** 학생이 보는 행사 목록과 행사 페이지. now는 브라우저 시계가 틀려도 남은 시간을 맞게 세기 위한 서버 시각이다. */
@RestController
class EventController {

    record ListResponse(List<EventView> events, long now) {
    }

    record EventResponse(EventView event, long now) {
    }

    record CacheStats(long cacheHit, long cacheMiss, double hitRatio, boolean cacheEnabled, boolean redisGate,
            String instance) {
    }

    private final EventService service;
    private final EventCache cache;
    private final OnmarkProperties props;

    EventController(EventService service, EventCache cache, OnmarkProperties props) {
        this.service = service;
        this.cache = cache;
        this.props = props;
    }

    @GetMapping("/api/events")
    ResponseEntity<ListResponse> list() {
        Cached<List<EventView>> found = service.list();
        return ResponseEntity.ok().header("X-Cache", found.status())
                .body(new ListResponse(found.value(), System.currentTimeMillis()));
    }

    @GetMapping("/api/events/{id:\\d{1,9}}")
    ResponseEntity<EventResponse> get(@PathVariable int id) {
        Cached<EventView> found = service.get(id);
        return ResponseEntity.ok().header("X-Cache", found.status())
                .body(new EventResponse(found.value(), System.currentTimeMillis()));
    }

    @GetMapping("/api/stats")
    CacheStats stats() {
        long hit = cache.hits.sum();
        long miss = cache.misses.sum();
        double ratio = hit + miss == 0 ? 0 : Math.round(10_000.0 * hit / (hit + miss)) / 10_000.0;
        return new CacheStats(hit, miss, ratio, props.cacheEnabled(), props.redisGate(), props.instance());
    }
}
