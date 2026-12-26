package com.onmark.event;

import com.onmark.common.NotFoundException;
import com.onmark.event.EventCache.Cached;
import java.util.List;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;

@Service
class EventService {

    private static final String LIST = "cache:events";
    private static final TypeReference<List<EventView>> LIST_TYPE = new TypeReference<>() {
    };
    private static final TypeReference<EventView> EVENT_TYPE = new TypeReference<>() {
    };

    private final EventRepository events;
    private final EventCache cache;

    EventService(EventRepository events, EventCache cache) {
        this.events = events;
        this.cache = cache;
    }

    Cached<List<EventView>> list() {
        return cache.get(LIST, LIST_TYPE, events::findSummaries);
    }

    Cached<EventView> get(int id) {
        Cached<EventView> found = cache.get("cache:event:" + id, EVENT_TYPE, () -> events.findView(id).orElse(null));
        if (found.value() == null) {
            throw new NotFoundException("없는 행사입니다");
        }
        return found;
    }
}
