package com.onmark.registration;

import com.onmark.registration.RegistrationResult.Code;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class RegistrationController {

    private final RegistrationService service;

    RegistrationController(RegistrationService service) {
        this.service = service;
    }

    @PostMapping("/api/events/{id:\\d{1,9}}/register")
    ResponseEntity<RegistrationResult> register(@PathVariable int id, @RequestBody Student student) {
        return created(service.register(id, student));
    }

    @PostMapping("/api/events/{id:\\d{1,9}}/wait")
    ResponseEntity<RegistrationResult> joinWaitlist(@PathVariable int id, @RequestBody Student student) {
        return created(service.joinWaitlist(id, student));
    }

    private static ResponseEntity<RegistrationResult> created(RegistrationResult result) {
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
