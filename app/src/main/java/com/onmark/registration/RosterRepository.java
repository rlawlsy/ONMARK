package com.onmark.registration;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 학생회가 보는 명단. */
@Repository
public class RosterRepository {

    public record Confirmed(int ticketNo, String studentId, Instant createdAt) {
    }

    public record Waiting(String studentId, Instant createdAt) {
    }

    private final JdbcClient jdbc;

    RosterRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<Confirmed> findConfirmed(int eventId) {
        return jdbc.sql("SELECT ticket_no, student_id, created_at FROM registrations WHERE event_id = :eventId ORDER BY id")
                .param("eventId", eventId)
                .query((row, n) -> new Confirmed(row.getInt("ticket_no"), row.getString("student_id"),
                        row.getObject("created_at", OffsetDateTime.class).toInstant()))
                .list();
    }

    public List<Waiting> findWaiting(int eventId) {
        return jdbc.sql("SELECT student_id, created_at FROM waitlist WHERE event_id = :eventId ORDER BY id")
                .param("eventId", eventId)
                .query((row, n) -> new Waiting(row.getString("student_id"),
                        row.getObject("created_at", OffsetDateTime.class).toInstant()))
                .list();
    }

    /** 부하 시험용: 모든 신청을 지우고 정원을 다시 맞춘다. */
    public void reset(int seats) {
        jdbc.sql("TRUNCATE registrations, waitlist").update();
        jdbc.sql("UPDATE events SET remaining = :seats, capacity = :seats, issued = 0").param("seats", seats).update();
    }
}
