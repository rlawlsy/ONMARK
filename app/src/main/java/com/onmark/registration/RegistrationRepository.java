package com.onmark.registration;

import com.onmark.registration.RegistrationResult.Code;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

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

    /**
     * waitable은 대기를 눌러도 되는 사람 수, opensInMs는 오픈까지 남은 시간(열렸으면 0 이하)이다.
     * waitable에는 남은 자리도 더한다. 마지막 자리들이 DB에 저장되는 중이면 아직 남은 것으로 보여, 대기 자리가 있는데도
     * 마감이라고 답하게 되기 때문이다.
     */
    record SeatInfo(int remaining, int waitable, boolean closed, long opensInMs) {
    }

    /** 문지기(SeatGate)가 Redis에 적어 둘 값. */
    Optional<SeatInfo> findSeatInfo(int eventId) {
        return jdbc.sql("""
                SELECT remaining, closed_at IS NOT NULL AS closed,
                  (remaining + greatest(wait_limit - (SELECT count(*) FROM waitlist w WHERE w.event_id = events.id), 0))::int AS waitable,
                  ceil(extract(epoch FROM opens_at - now()) * 1000)::bigint AS opens_in_ms
                FROM events WHERE id = :eventId
                """)
                .param("eventId", eventId)
                .query((row, n) -> new SeatInfo(row.getInt("remaining"), row.getInt("waitable"),
                        row.getBoolean("closed"), row.getLong("opens_in_ms")))
                .optional();
    }

    /** 학번과 비밀번호가 맞는 신청이나 대기가 있는지. */
    boolean exists(int eventId, String studentId, String pinHash) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM registrations
                    WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash)
                  OR EXISTS (SELECT 1 FROM waitlist
                    WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash)
                """)
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash)
                .query(Boolean.class).single();
    }

    record StoredRegistration(MyRegistration view, String pinHash) {
    }

    /** 한 학번의 신청과 대기 전부. 비밀번호가 맞는지는 부르는 쪽에서 본다. */
    List<StoredRegistration> findByStudent(String studentId) {
        return jdbc.sql("""
                SELECT m.*, e.title, e.place, e.held_at FROM (
                  SELECT event_id, 'CONFIRMED' AS status, ticket_no, NULL::int AS position, created_at, pin_hash
                  FROM registrations WHERE student_id = :studentId
                  UNION ALL
                  SELECT w.event_id, 'WAITING', NULL,
                    (SELECT count(*)::int FROM waitlist x WHERE x.event_id = w.event_id AND x.id <= w.id), w.created_at, w.pin_hash
                  FROM waitlist w WHERE w.student_id = :studentId
                ) m JOIN events e ON e.id = m.event_id ORDER BY m.created_at
                """)
                .param("studentId", studentId)
                .query((row, n) -> new StoredRegistration(
                        new MyRegistration(row.getInt("event_id"), row.getString("status"),
                                row.getObject("ticket_no", Integer.class), row.getObject("position", Integer.class),
                                instant(row, "created_at"), row.getString("title"), row.getString("place"), instant(row, "held_at")),
                        row.getString("pin_hash")))
                .list();
    }

    private static Instant instant(ResultSet row, String column) throws SQLException {
        OffsetDateTime time = row.getObject(column, OffsetDateTime.class);
        return time == null ? null : time.toInstant();
    }

    // ---------- 아래는 WaitlistService가 한 트랜잭션으로 묶어 부른다 ----------

    record LockedEvent(int remaining, int waitLimit, boolean early, boolean closed) {
    }

    /** 행사 줄을 잠그고 읽는다. 트랜잭션이 끝날 때까지 다른 사람은 이 행사의 자리를 바꾸지 못한다. */
    Optional<LockedEvent> lockEvent(int eventId) {
        return jdbc.sql("""
                SELECT remaining, wait_limit, opens_at > now() AS early, closed_at IS NOT NULL AS closed
                FROM events WHERE id = :eventId FOR UPDATE
                """)
                .param("eventId", eventId).query(LockedEvent.class).optional();
    }

    record WaitState(boolean registered, boolean waiting, int count) {
    }

    /** 이 학생이 이미 신청했거나 줄을 섰는지, 지금 몇 명이 기다리는지. */
    WaitState waitState(int eventId, String studentId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM registrations WHERE event_id = :eventId AND student_id = :studentId) AS registered,
                  EXISTS (SELECT 1 FROM waitlist WHERE event_id = :eventId AND student_id = :studentId) AS waiting,
                  (SELECT count(*)::int FROM waitlist WHERE event_id = :eventId) AS count
                """)
                .param("eventId", eventId).param("studentId", studentId).query(WaitState.class).single();
    }

    void addWaiting(int eventId, String studentId, String pinHash) {
        jdbc.sql("INSERT INTO waitlist (event_id, student_id, pin_hash) VALUES (:eventId, :studentId, :pinHash)")
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash).update();
    }

    /** 맨 앞 대기자를 새 번호표로 신청 명단에 옮긴다. 대기자가 없으면 false. */
    boolean promoteNext(int eventId) {
        return jdbc.sql("""
                WITH next AS (
                  DELETE FROM waitlist WHERE id = (SELECT id FROM waitlist WHERE event_id = :eventId ORDER BY id LIMIT 1)
                  RETURNING student_id, pin_hash
                ), ev AS (
                  UPDATE events SET issued = issued + 1 WHERE id = :eventId AND EXISTS (SELECT 1 FROM next) RETURNING issued
                )
                INSERT INTO registrations (event_id, student_id, pin_hash, ticket_no)
                SELECT :eventId, next.student_id, next.pin_hash, ev.issued FROM next, ev
                """).param("eventId", eventId).update() == 1;
    }

    void addSeat(int eventId) {
        jdbc.sql("UPDATE events SET remaining = remaining + 1 WHERE id = :eventId").param("eventId", eventId).update();
    }

    void removeSeat(int eventId) {
        jdbc.sql("UPDATE events SET remaining = remaining - 1 WHERE id = :eventId").param("eventId", eventId).update();
    }

    boolean hasStudents(int eventId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM registrations WHERE event_id = :eventId)
                  OR EXISTS (SELECT 1 FROM waitlist WHERE event_id = :eventId)
                """).param("eventId", eventId).query(Boolean.class).single();
    }

    boolean deleteRegistration(int eventId, String studentId, String pinHash) {
        return jdbc.sql("DELETE FROM registrations WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash")
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash).update() == 1;
    }

    boolean deleteWaiting(int eventId, String studentId, String pinHash) {
        return jdbc.sql("DELETE FROM waitlist WHERE event_id = :eventId AND student_id = :studentId AND pin_hash = :pinHash")
                .param("eventId", eventId).param("studentId", studentId).param("pinHash", pinHash).update() == 1;
    }

    /** 자리를 얻지 못한 이유. */
    Code whyRejected(int eventId) {
        return jdbc.sql("SELECT opens_at > now() AS early, closed_at IS NOT NULL AS closed FROM events WHERE id = :eventId")
                .param("eventId", eventId)
                .query((row, n) -> row.getBoolean("closed") ? Code.CLOSED : row.getBoolean("early") ? Code.NOT_OPEN : Code.SOLD_OUT)
                .optional().orElse(Code.NOT_FOUND);
    }
}
