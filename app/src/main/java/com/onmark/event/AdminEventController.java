package com.onmark.event;

import com.onmark.stats.LiveStats;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 학생회 기능. 토큰은 AdminInterceptor가 먼저 확인한다. */
@RestController
@RequestMapping("/api/admin/events")
class AdminEventController {

    private static final String ONE = "/{id:\\d{1,9}}";

    record ListResponse(List<EventView> events, long now) {
    }

    record SavedResponse(EventView event) {
    }

    record CloseRequest(Boolean closed) {
    }

    record RemovedResponse(boolean removed) {
    }

    record LiveResponse(long now, boolean dbOk, EventView event, boolean shared, List<LiveStats.Server> servers,
            List<LiveStats.Second> seconds) {
    }

    private final AdminEventService service;
    private final EventMonitor monitor;

    AdminEventController(AdminEventService service, EventMonitor monitor) {
        this.service = service;
        this.monitor = monitor;
    }

    @GetMapping
    ListResponse list() {
        return new ListResponse(service.list(), System.currentTimeMillis());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    SavedResponse create(@Valid @RequestBody EventForm form) {
        return new SavedResponse(service.create(form));
    }

    @PutMapping(ONE)
    SavedResponse update(@PathVariable int id, @Valid @RequestBody EventForm form) {
        return new SavedResponse(service.update(id, form));
    }

    /** closed를 false로 보내면 다시 열고, 안 보내면 마감한다. */
    @PostMapping(ONE + "/close")
    SavedResponse close(@PathVariable int id, @RequestBody(required = false) CloseRequest request) {
        boolean closed = request == null || !Boolean.FALSE.equals(request.closed());
        return new SavedResponse(service.setClosed(id, closed));
    }

    @DeleteMapping(ONE)
    RemovedResponse delete(@PathVariable int id) {
        service.delete(id);
        return new RemovedResponse(true);
    }

    @GetMapping(ONE + "/registrations")
    AdminEventService.Roster roster(@PathVariable int id) {
        return service.roster(id);
    }

    @GetMapping(ONE + "/live")
    LiveResponse live(@PathVariable int id) {
        EventMonitor.Snapshot now = monitor.look(id);
        return new LiveResponse(System.currentTimeMillis(), now.dbOk(), now.event(), now.live().shared(),
                now.live().servers(), now.live().seconds());
    }
}
