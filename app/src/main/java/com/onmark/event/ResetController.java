package com.onmark.event;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 부하 시험 전에 모든 신청을 지우는 주소. 토큰은 AdminInterceptor가 먼저 확인한다. */
@RestController
class ResetController {

    record ResetRequest(Integer seats) {
    }

    record ResetResponse(boolean reset) {
    }

    private final AdminEventService service;

    ResetController(AdminEventService service) {
        this.service = service;
    }

    @PostMapping("/admin/reset")
    ResetResponse reset(@RequestBody(required = false) ResetRequest request) {
        boolean given = request != null && request.seats() != null && request.seats() != 0;
        service.reset(given ? request.seats() : 300);
        return new ResetResponse(true);
    }
}
