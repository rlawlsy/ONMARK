package com.onmark.registration;

import com.onmark.common.OnmarkProperties;
import com.onmark.registration.RegistrationResult.Code;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * 비밀번호 4자리를 하나씩 넣어 보는 것을 막는다. 학번마다 10분에 5번까지만 틀릴 수 있다.
 *
 * <p>@Transactional로 묶지 않는다. 올린 횟수가 바로 확정돼야 동시에 온 다른 요청에도 보인다.
 */
@Component
class PinLimiter {

    private record Attempt(int fails, int retry) {
    }

    private final JdbcClient jdbc;
    private final int maxFails;
    private final int windowSec;

    PinLimiter(JdbcClient jdbc, OnmarkProperties props) {
        this.jdbc = jdbc;
        this.maxFails = props.pinMaxFails();
        this.windowSec = props.pinWindowSec();
    }

    /** check는 비밀번호를 확인해 결과를 준다. 틀리면 빈 값. */
    RegistrationResult attempt(String studentId, Supplier<Optional<RegistrationResult>> check) {
        // 확인하기 "전에" 횟수를 올린다. 확인한 뒤에 올리면 한꺼번에 보낸 요청이 모두 통과한다.
        Attempt attempt = countUp(studentId);
        if (attempt.fails() > maxFails) {
            return RegistrationResult.locked(Math.max(attempt.retry(), 1));
        }
        Optional<RegistrationResult> found = check.get();
        if (found.isEmpty()) {
            return RegistrationResult.rejected(Code.WRONG_PIN);
        }
        // 맞으면 방금 올린 1만 뺀다. 0으로 지우면 자기가 아는 비밀번호로 횟수를 계속 되돌릴 수 있다.
        jdbc.sql("UPDATE pin_attempts SET fails = greatest(fails - 1, 0) WHERE student_id = :studentId")
                .param("studentId", studentId).update();
        return found.get();
    }

    /** 처음이면 1로 시작하고, 시간이 지났으면 1부터 다시 세고, 아니면 하나 올린다. */
    private Attempt countUp(String studentId) {
        return jdbc.sql("""
                INSERT INTO pin_attempts AS p (student_id, fails, window_start) VALUES (:studentId, 1, now())
                ON CONFLICT (student_id) DO UPDATE SET
                  fails = CASE WHEN p.window_start < now() - :window * interval '1 second' THEN 1 ELSE p.fails + 1 END,
                  window_start = CASE WHEN p.window_start < now() - :window * interval '1 second' THEN now() ELSE p.window_start END
                RETURNING fails, ceil(extract(epoch FROM window_start - now()) + :window)::int AS retry
                """)
                .param("studentId", studentId).param("window", windowSec).query(Attempt.class).single();
    }
}
