package com.onmark.registration;

import com.onmark.registration.RegistrationRepository.LockedEvent;
import com.onmark.registration.RegistrationRepository.WaitState;
import com.onmark.registration.RegistrationResult.Code;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * 대기 줄. 지키는 규칙: 대기자가 있으면 남은 자리는 0이다. 그래야 새로 온 사람이 대기자보다 먼저 자리를 가져가지 못한다.
 *
 * <p>RegistrationService와 클래스를 나눈 이유: @Transactional은 다른 객체가 부를 때만 걸린다.
 * 같은 클래스 안에서 부르면 묶이지 않는다.
 */
@Service
public class WaitlistService {

    private final RegistrationRepository registrations;

    WaitlistService(RegistrationRepository registrations) {
        this.registrations = registrations;
    }

    @Transactional
    RegistrationResult join(int eventId, String studentId, String pinHash) {
        Optional<LockedEvent> locked = registrations.lockEvent(eventId);
        if (locked.isEmpty()) {
            return RegistrationResult.rejected(Code.NOT_FOUND);
        }
        LockedEvent event = locked.get();
        if (event.closed()) {
            return RegistrationResult.rejected(Code.CLOSED);
        }
        if (event.early()) {
            return RegistrationResult.rejected(Code.NOT_OPEN);
        }
        // 누르는 사이에 자리가 났으면 줄을 세우지 않고 바로 신청한다.
        if (event.remaining() > 0) {
            return RegistrationResult.ok(registrations.takeSeat(eventId, studentId, pinHash).orElseThrow());
        }
        WaitState now = registrations.waitState(eventId, studentId);
        if (now.registered()) {
            return RegistrationResult.rejected(Code.DUPLICATE);
        }
        if (now.waiting()) {
            return RegistrationResult.rejected(Code.ALREADY_WAITING);
        }
        if (now.count() >= event.waitLimit()) {
            return RegistrationResult.rejected(Code.WAIT_FULL);
        }
        registrations.addWaiting(eventId, studentId, pinHash);
        return RegistrationResult.waiting(now.count() + 1);
    }

    /** 신청이나 대기를 취소한다. 어떤 자리가 비었는지 돌려준다. 이미 취소돼 지울 것이 없으면 빈 값. */
    @Transactional
    Optional<SeatKind> cancel(int eventId, String studentId, String pinHash) {
        // 행사 줄을 먼저 잠근다. 신청도 행사 줄부터 잠그므로, 순서가 같아야 서로를 기다리다 멈추는 일이 없다.
        registrations.lockEvent(eventId);
        if (registrations.deleteRegistration(eventId, studentId, pinHash)) {
            if (registrations.promoteNext(eventId)) {
                return Optional.of(SeatKind.WAITS); // 자리는 맨 앞 대기자가 이어받고, 대기 자리가 하나 빈다
            }
            registrations.addSeat(eventId);
            return Optional.of(SeatKind.SEATS);
        }
        return registrations.deleteWaiting(eventId, studentId, pinHash) ? Optional.of(SeatKind.WAITS) : Optional.empty();
    }

    /** 정원이 늘어 남은 자리가 생기면 대기자에게 먼저 준다. 행사 줄을 잠근 트랜잭션 안에서만 부를 수 있다. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void fillSeats(int eventId, int seats) {
        for (int left = seats; left > 0 && registrations.promoteNext(eventId); left--) {
            registrations.removeSeat(eventId);
        }
    }

    /** 신청했거나 줄을 선 사람이 있는지. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean hasStudents(int eventId) {
        return registrations.hasStudents(eventId);
    }
}
