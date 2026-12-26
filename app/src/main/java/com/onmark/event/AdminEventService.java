package com.onmark.event;

import java.util.List;
import org.springframework.stereotype.Service;

@Service
class AdminEventService {

    private final EventRepository events;
    private final EventCache cache;

    AdminEventService(EventRepository events, EventCache cache) {
        this.events = events;
        this.cache = cache;
    }

    /** 학생회 화면은 방금 바뀐 값이 보여야 하므로 캐시를 거치지 않는다. */
    List<EventView> list() {
        return events.findAllViews();
    }

    EventView create(EventForm form) {
        Event saved = events.save(new Event(form)); // INSERT가 나가고, DB가 정한 번호가 saved에 채워진다
        cache.evict(saved.getId());
        return events.findView(saved.getId()).orElseThrow();
    }
}
