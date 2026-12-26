package com.onmark.registration;

import com.onmark.registration.RegistrationResult.Code;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** 신청은 JPA 대신 SQL을 직접 쓴다. JPA의 "꺼내 와서 고치고 저장"은 그 사이에 다른 사람이 끼어들 틈이 생긴다. */
@Repository
class RegistrationRepository {

    private final JdbcClient jdbc;

    RegistrationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 자리가 있으면 하나 줄이고 번호표를 만든다. 자리가 없으면 빈 값.
     * 한 문장이라 확인과 차감 사이에 틈이 없고, 명단에 넣다가 실패하면 줄인 자리도 함께 되돌아간다.
     */
    Optional<Integer> takeSeat(int eventId, String studentId, String pinHash) {
        return jdbc.sql("""
                WITH seat AS (
                  UPDATE events SET remaining = remaining - 1, issued = issued + 1
                  WHERE id = :eventId AND remaining > 0 AND opens_at <= now() AND closed_at IS NULL
                  RETURNING issued
                )
                INSERT INTO registrations (event_id, student_id, pin_hash, ticket_no)
                SELECT :eventId, :studentId, :pinHash, issued FROM seat
                RETURNING ticket_no
                """)
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash)
                .query(Integer.class).optional();
    }

    /** opensInMs는 오픈까지 남은 시간이다. 이미 열렸으면 0 이하. */
    record SeatInfo(int remaining, boolean closed, long opensInMs) {
    }

    /** 문지기(SeatGate)가 Redis에 적어 둘 값. */
    Optional<SeatInfo> findSeatInfo(int eventId) {
        return jdbc.sql("""
                SELECT remaining, closed_at IS NOT NULL AS closed,
                  ceil(extract(epoch FROM opens_at - now()) * 1000)::bigint AS opens_in_ms
                FROM events WHERE id = :eventId
                """)
                .param("eventId", eventId)
                .query((row, n) -> new SeatInfo(row.getInt("remaining"), row.getBoolean("closed"), row.getLong("opens_in_ms")))
                .optional();
    }

    /** 학번과 비밀번호가 맞는 신청이 있는지. */
    boolean exists(int eventId, String studentId, String pinHash) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM registrations
                  WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash)
                """)
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash)
                .query(Boolean.class).single();
    }

    /**
     * 신청을 지우고 자리를 하나 늘린다. 둘 다 되거나 둘 다 안 된다. 이미 취소돼 지울 것이 없으면 false.
     * 행사 줄을 먼저 잠근다. 신청도 행사 줄부터 잠그므로, 순서가 같아야 서로를 기다리다 멈추는 일이 없다.
     */
    @Transactional
    boolean cancel(int eventId, String studentId, String pinHash) {
        jdbc.sql("SELECT id FROM events WHERE id = :eventId FOR UPDATE")
                .param("eventId", eventId).query(Integer.class).optional();
        int deleted = jdbc.sql("""
                DELETE FROM registrations
                WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash
                """)
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash).update();
        if (deleted == 0) {
            return false;
        }
        jdbc.sql("UPDATE events SET remaining = remaining + 1 WHERE id = :eventId").param("eventId", eventId).update();
        return true;
    }

    /** 자리를 얻지 못한 이유. */
    Code whyRejected(int eventId) {
        return jdbc.sql("SELECT opens_at > now() AS early, closed_at IS NOT NULL AS closed FROM events WHERE id = :eventId")
                .param("eventId", eventId)
                .query((row, n) -> row.getBoolean("closed") ? Code.CLOSED : row.getBoolean("early") ? Code.NOT_OPEN : Code.SOLD_OUT)
                .optional().orElse(Code.NOT_FOUND);
    }
}
