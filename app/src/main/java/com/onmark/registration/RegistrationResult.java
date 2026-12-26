package com.onmark.registration;

import com.fasterxml.jackson.annotation.JsonInclude;

/** 신청 결과. ticketNo(번호표)는 성공했을 때만 있다. */
@JsonInclude(JsonInclude.Include.NON_NULL)
record RegistrationResult(Code result, Integer ticketNo) {

    enum Code {
        OK(201), SOLD_OUT(409), DUPLICATE(409), NOT_OPEN(403), CLOSED(403), NOT_FOUND(404);

        final int status; // HTTP 상태 코드

        Code(int status) {
            this.status = status;
        }
    }

    static RegistrationResult ok(int ticketNo) {
        return new RegistrationResult(Code.OK, ticketNo);
    }

    static RegistrationResult rejected(Code reason) {
        return new RegistrationResult(reason, null);
    }
}
