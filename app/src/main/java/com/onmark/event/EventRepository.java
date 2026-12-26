package com.onmark.event;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

interface EventRepository extends JpaRepository<Event, Integer> {

    // 엔티티로 읽고 행사마다 대기 인원을 따로 세면 쿼리가 행사 수만큼 나간다(N+1). 한 번에 세어 EventView로 바로 받는다.
    String COLUMNS = """
            e.id, e.title, e.place, e.heldAt, e.capacity, e.remaining, e.opensAt, e.closedAt, e.waitLimit,
            (select count(w) from Waiting w where w.eventId = e.id)""";

    @Query("select new com.onmark.event.EventView(" + COLUMNS + ") from Event e order by e.id")
    List<EventView> findSummaries();

    @Query("select new com.onmark.event.EventView(" + COLUMNS + ", e.description) from Event e where e.id = :id")
    Optional<EventView> findView(int id);

    /** 학생회 목록. 새로 만든 행사가 위에 오고 설명도 들어 있다. */
    @Query("select new com.onmark.event.EventView(" + COLUMNS + ", e.description) from Event e order by e.id desc")
    List<EventView> findAllViews();

    /** 행사 줄을 잠그고 읽는다. 트랜잭션이 끝날 때까지 신청·취소가 자리를 바꾸지 못한다. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from Event e where e.id = :id")
    Optional<Event> findLocked(int id);
}
