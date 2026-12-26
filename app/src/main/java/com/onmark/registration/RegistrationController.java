package com.onmark.registration;

import com.onmark.common.BadRequestException;
import com.onmark.registration.RegistrationResult.Code;
import com.onmark.stats.LiveStats;
import com.onmark.stats.LiveStats.Outcome;
import java.util.function.Supplier;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class RegistrationController {

    private final RegistrationService service;
    private final LiveStats stats;

    RegistrationController(RegistrationService service, LiveStats stats) {
        this.service = service;
        this.stats = stats;
    }

    @PostMapping("/api/events/{id:\\d{1,9}}/register")
    ResponseEntity<RegistrationResult> register(@PathVariable int id, @RequestBody Student student) {
        return counted(id, () -> service.register(id, student));
    }

    @PostMapping("/api/events/{id:\\d{1,9}}/wait")
    ResponseEntity<RegistrationResult> joinWaitlist(@PathVariable int id, @RequestBody Student student) {
        return counted(id, () -> service.joinWaitlist(id, student));
    }

    /** 신청과 대기는 결과를 상황판에 세고 답한다. */
    private ResponseEntity<RegistrationResult> counted(int id, Supplier<RegistrationResult> action) {
        RegistrationResult result;
        try {
            result = action.get();
        } catch (BadRequestException e) { // 잘못 적은 학번은 서버 오류가 아니다
            throw e;
        } catch (RuntimeException e) {
            stats.count(id, Outcome.FAIL);
            throw e;
        }
        switch (result.result()) {
            case OK -> stats.count(id, Outcome.OK);
            case SOLD_OUT, WAIT_FULL, WAITING -> stats.count(id, Outcome.FULL);
            default -> { }
        }
        int status = result.result() == Code.OK ? 201 : result.result().status; // 201은 "새로 만들었다"는 뜻이다
        return ResponseEntity.status(status).body(result);
    }

    @PostMapping("/api/events/{id:\\d{1,9}}/cancel")
    ResponseEntity<RegistrationResult> cancel(@PathVariable int id, @RequestBody Student student) {
        RegistrationResult result = service.cancel(id, student);
        return ResponseEntity.status(result.result().status).body(result);
    }

    @PostMapping("/api/my")
    ResponseEntity<RegistrationResult> mine(@RequestBody Student student) {
        RegistrationResult result = service.findMine(student);
        return ResponseEntity.status(result.result().status).body(result);
    }
}
