package com.onmark.registration;

import com.onmark.common.BadRequestException;
import com.onmark.registration.RegistrationRepository.StoredRegistration;
import com.onmark.registration.RegistrationResult.Code;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.RedisSystemException;
import org.springframework.stereotype.Service;

@Service
class RegistrationService {

    private static final Logger log = LoggerFactory.getLogger(RegistrationService.class);

    private final RegistrationRepository registrations;
    private final WaitlistService waitlist;
    private final PinHasher pinHasher;
    private final SeatGate gate;
    private final PinLimiter pinLimiter;
    private final SaveQueue saveQueue;

    RegistrationService(RegistrationRepository registrations, WaitlistService waitlist, PinHasher pinHasher,
            SeatGate gate, PinLimiter pinLimiter, SaveQueue saveQueue) {
        this.registrations = registrations;
        this.waitlist = waitlist;
        this.pinHasher = pinHasher;
        this.gate = gate;
        this.pinLimiter = pinLimiter;
        this.saveQueue = saveQueue;
    }

    RegistrationResult register(int eventId, Student student) {
        String pinHash = checkAndHash(eventId, student);
        return throughGate(SeatKind.SEATS, eventId, Code.OK, () -> {
            Optional<Integer> ticketNo = registrations.takeSeat(eventId, student.studentId(), pinHash);
            return ticketNo.isPresent()
                    ? RegistrationResult.ok(ticketNo.get())
                    : RegistrationResult.rejected(registrations.whyRejected(eventId));
        });
    }

    RegistrationResult joinWaitlist(int eventId, Student student) {
        String pinHash = checkAndHash(eventId, student);
        return throughGate(SeatKind.WAITS, eventId, Code.WAITING,
                () -> waitlist.join(eventId, student.studentId(), pinHash));
    }

    RegistrationResult cancel(int eventId, Student student) {
        String pinHash = checkAndHash(eventId, student);
        return pinLimiter.attempt(student.studentId(), () -> cancelIfMine(eventId, student.studentId(), pinHash));
    }

    private Optional<RegistrationResult> cancelIfMine(int eventId, String studentId, String pinHash) {
        if (!registrations.exists(eventId, studentId, pinHash)) {
            return Optional.empty();
        }
        Optional<SeatKind> freed = waitlist.cancel(eventId, studentId, pinHash);
        // Redis 자리는 DB에 취소가 확정된 뒤에 돌려준다. 먼저 돌려주면 아직 없는 자리로 사람을 보내게 된다.
        if (freed.isPresent() && gate.isOpen()) {
            gate.giveBack(freed.get(), eventId);
        }
        // 동시에 두 번 눌러도 자리는 한 번만 늘고, 둘 다 취소된 것으로 답한다.
        return Optional.of(RegistrationResult.cancelled());
    }

    /** 비밀번호가 맞는 신청과 대기만 보여 준다. 행사마다 다른 비밀번호를 쓸 수 있다. */
    RegistrationResult findMine(Student student) {
        check(student);
        return pinLimiter.attempt(student.studentId(), () -> {
            List<MyRegistration> mine = registrations.findByStudent(student.studentId()).stream()
                    .filter(r -> r.pinHash().equals(pinHasher.hash(r.view().eventId(), student.studentId(), student.pin())))
                    .map(StoredRegistration::view)
                    .toList();
            return mine.isEmpty() ? Optional.empty() : Optional.of(RegistrationResult.mine(mine));
        });
    }

    /** Redis에서 자리를 먼저 잡은 사람만 DB에 저장(save)하러 간다. success는 자리를 실제로 쓴 결과다. */
    private RegistrationResult throughGate(SeatKind kind, int eventId, Code success, Supplier<RegistrationResult> save) {
        boolean taken = false;
        if (gate.isOpen()) {
            try {
                Code answer = gate.take(kind, eventId);
                if (answer != Code.OK) {
                    return RegistrationResult.rejected(answer); // DB까지 가지 않는다
                }
                taken = true;
            } catch (RedisConnectionFailureException | RedisSystemException | QueryTimeoutException e) {
                log.warn("gate_fail: {}", e.getMessage()); // Redis에 문제가 생기면 DB만으로 정한다
            }
        }

        RegistrationResult result = null;
        try {
            result = saveQueue.inOrder(save);
            return result;
        } catch (DuplicateKeyException e) { // 같은 행사에 같은 학번은 DB가 막는다
            return RegistrationResult.rejected(Code.DUPLICATE);
        } finally {
            // 자리를 쓰지 못했으면(오류 포함) 돌려준다. DB가 다 찼다고 하면 Redis 숫자가 실제보다 컸던 것이라 두어야 맞다.
            boolean keep = result != null && (result.result() == success || result.result() == kind.full);
            if (taken && !keep) {
                gate.giveBack(kind, eventId);
            }
        }
    }

    private String checkAndHash(int eventId, Student student) {
        check(student);
        return pinHasher.hash(eventId, student.studentId(), student.pin());
    }

    private static void check(Student student) {
        if (student.studentId() == null || !student.studentId().matches("[0-9]{8}")) {
            throw new BadRequestException("학번은 숫자 8자리입니다");
        }
        if (student.pin() == null || !student.pin().matches("[0-9]{4}")) {
            throw new BadRequestException("비밀번호는 숫자 4자리입니다");
        }
    }
}
