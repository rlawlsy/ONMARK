package com.onmark.registration;

import com.onmark.common.Warmup;
import org.springframework.stereotype.Component;

/** 없는 행사는 SeatGate가 먼저 거절해 DB까지 가지 않는다. 신청을 저장하는 길은 여기서 따로 연습한다. */
@Component
class RegistrationPractice implements Warmup.Practice {

    private static final int NO_EVENT = 0; // 행사 번호는 1부터라 바뀌는 줄이 없다
    private static final String STUDENT_ID = "00000000";

    private final RegistrationRepository registrations;
    private final WaitlistService waitlist;
    private final PinHasher pinHasher;

    RegistrationPractice(RegistrationRepository registrations, WaitlistService waitlist, PinHasher pinHasher) {
        this.registrations = registrations;
        this.waitlist = waitlist;
        this.pinHasher = pinHasher;
    }

    @Override
    public void run() {
        String pinHash = pinHasher.hash(NO_EVENT, STUDENT_ID, "0000");
        registrations.takeSeat(NO_EVENT, STUDENT_ID, pinHash);
        waitlist.join(NO_EVENT, STUDENT_ID, pinHash);
    }
}
