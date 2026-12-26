package com.onmark.registration;

import com.onmark.common.BadRequestException;
import com.onmark.registration.RegistrationResult.Code;
import java.util.Optional;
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
    private final PinHasher pinHasher;
    private final SeatGate gate;

    RegistrationService(RegistrationRepository registrations, PinHasher pinHasher, SeatGate gate) {
        this.registrations = registrations;
        this.pinHasher = pinHasher;
        this.gate = gate;
    }

    RegistrationResult register(int eventId, Student student) {
        check(student);
        boolean taken = false;
        if (gate.isOpen()) {
            try {
                Code answer = gate.take(eventId);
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
            result = save(eventId, student);
            return result;
        } finally {
            // 신청하지 못했으면(오류 포함) 잡은 자리를 돌려준다. DB가 매진이라고 하면 Redis 숫자가 실제보다 컸던 것이라 두어야 맞다.
            boolean keep = result != null && (result.result() == Code.OK || result.result() == Code.SOLD_OUT);
            if (taken && !keep) {
                gate.giveBack(eventId);
            }
        }
    }

    RegistrationResult cancel(int eventId, Student student) {
        check(student);
        String pinHash = pinHasher.hash(eventId, student.studentId(), student.pin());
        if (!registrations.exists(eventId, student.studentId(), pinHash)) {
            return RegistrationResult.rejected(Code.WRONG_PIN);
        }
        boolean freed = registrations.cancel(eventId, student.studentId(), pinHash);
        // Redis 자리는 DB에 취소가 확정된 뒤에 돌려준다. 먼저 돌려주면 아직 없는 자리로 사람을 보내게 된다.
        if (freed && gate.isOpen()) {
            gate.giveBack(eventId);
        }
        return RegistrationResult.cancelled(); // 동시에 두 번 눌러도 자리는 한 번만 늘고, 둘 다 취소된 것으로 답한다
    }

    /** DB에 신청을 저장한다. 최종 판정은 여기서 난다. */
    private RegistrationResult save(int eventId, Student student) {
        String pinHash = pinHasher.hash(eventId, student.studentId(), student.pin());
        try {
            Optional<Integer> ticketNo = registrations.takeSeat(eventId, student.studentId(), pinHash);
            if (ticketNo.isPresent()) {
                return RegistrationResult.ok(ticketNo.get());
            }
        } catch (DuplicateKeyException e) { // 같은 행사에 같은 학번은 DB가 막는다
            return RegistrationResult.rejected(Code.DUPLICATE);
        }
        return RegistrationResult.rejected(registrations.whyRejected(eventId));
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
