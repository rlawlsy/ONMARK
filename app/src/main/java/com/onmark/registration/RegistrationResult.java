package com.onmark.registration;

import com.fasterxml.jackson.annotation.JsonInclude;

/** 신청·대기·취소의 결과. ticketNo(번호표)는 신청됐을 때, position(순번)은 줄을 섰을 때만 있다. */
@JsonInclude(JsonInclude.Include.NON_NULL)
record RegistrationResult(Code result, Integer ticketNo, Integer position) {

    enum Code {
        OK(200), WAITING(201), SOLD_OUT(409), WAIT_FULL(409), DUPLICATE(409), ALREADY_WAITING(409),
        NOT_OPEN(403), CLOSED(403), WRONG_PIN(403), NOT_FOUND(404);

        final int status; // HTTP 상태 코드

        Code(int status) {
            this.status = status;
        }
    }

    static RegistrationResult ok(int ticketNo) {
        return new RegistrationResult(Code.OK, ticketNo, null);
    }

    static RegistrationResult waiting(int position) {
        return new RegistrationResult(Code.WAITING, null, position);
    }

    static RegistrationResult cancelled() {
        return new RegistrationResult(Code.OK, null, null);
    }

    static RegistrationResult rejected(Code reason) {
        return new RegistrationResult(reason, null, null);
    }
}
