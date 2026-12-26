package com.onmark.event;

import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 학생회 기능. 토큰은 AdminInterceptor가 먼저 확인한다. */
@RestController
@RequestMapping("/api/admin/events")
class AdminEventController {

    record ListResponse(List<EventView> events, long now) {
    }

    record SavedResponse(EventView event) {
    }

    private final AdminEventService service;

    AdminEventController(AdminEventService service) {
        this.service = service;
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
}
