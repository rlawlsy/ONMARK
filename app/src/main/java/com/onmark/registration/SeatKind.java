package com.onmark.registration;

import com.onmark.registration.RegistrationResult.Code;

/** 문지기(SeatGate)가 세는 두 가지 자리. full은 다 찼을 때의 답이다. */
enum SeatKind {
    /** 신청 자리 */
    SEATS("seats:", Code.SOLD_OUT),
    /** 대기 자리 */
    WAITS("waits:", Code.WAIT_FULL);

    final String prefix;
    final Code full;

    SeatKind(String prefix, Code full) {
        this.prefix = prefix;
        this.full = full;
    }
}
