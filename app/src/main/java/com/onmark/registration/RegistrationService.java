package com.onmark.registration;

import com.onmark.common.BadRequestException;
import com.onmark.registration.RegistrationResult.Code;
import java.util.Optional;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

@Service
class RegistrationService {

    private final RegistrationRepository registrations;
    private final PinHasher pinHasher;

    RegistrationService(RegistrationRepository registrations, PinHasher pinHasher) {
        this.registrations = registrations;
        this.pinHasher = pinHasher;
    }

    RegistrationResult register(int eventId, Student student) {
        check(student);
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
