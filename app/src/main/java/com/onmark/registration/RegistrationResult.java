package com.onmark.registration;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * 신청·대기·취소·내 신청 확인의 결과. result 말고는 해당할 때만 있다.
 * ticketNo: 신청됐을 때의 번호표, position: 대기 순번, retryAfterSec: 잠겼을 때 풀리기까지 남은 초,
 * registrations: 내 신청 목록.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
record RegistrationResult(Code result, Integer ticketNo, Integer position, Integer retryAfterSec,
        List<MyRegistration> registrations) {

    enum Code {
        OK(200), WAITING(201), SOLD_OUT(409), WAIT_FULL(409), DUPLICATE(409), ALREADY_WAITING(409),
        NOT_OPEN(403), CLOSED(403), WRONG_PIN(403), NOT_FOUND(404), LOCKED(429);

        final int status; // HTTP 상태 코드

        Code(int status) {
            this.status = status;
        }
    }

    static RegistrationResult ok(int ticketNo) {
        return new RegistrationResult(Code.OK, ticketNo, null, null, null);
    }

    static RegistrationResult waiting(int position) {
        return new RegistrationResult(Code.WAITING, null, position, null, null);
    }

    static RegistrationResult cancelled() {
        return new RegistrationResult(Code.OK, null, null, null, null);
    }

    static RegistrationResult locked(int retryAfterSec) {
        return new RegistrationResult(Code.LOCKED, null, null, retryAfterSec, null);
    }

    static RegistrationResult mine(List<MyRegistration> registrations) {
        return new RegistrationResult(Code.OK, null, null, null, registrations);
    }

    static RegistrationResult rejected(Code reason) {
        return new RegistrationResult(reason, null, null, null, null);
    }
}
