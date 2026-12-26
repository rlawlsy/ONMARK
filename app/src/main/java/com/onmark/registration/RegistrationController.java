package com.onmark.registration;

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
        RegistrationResult result = service.register(id, student);
        return ResponseEntity.status(result.result().status).body(result);
    }
}
