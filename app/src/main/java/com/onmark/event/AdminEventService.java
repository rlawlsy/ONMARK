package com.onmark.event;

import com.onmark.common.NotFoundException;
import com.onmark.registration.RosterRepository;
import com.onmark.registration.SeatGate;
import java.util.List;
import org.springframework.stereotype.Service;

/** 행사를 바꾼 뒤 Redis에 적힌 옛 값을 지운다. 저장(커밋)이 끝난 뒤에 지워야 옛 값이 다시 채워지지 않는다. */
@Service
class AdminEventService {

    private final EventRepository events;
    private final EventEditor editor;
    private final EventCache cache;
    private final SeatGate gate;
    private final RosterRepository roster;

    AdminEventService(EventRepository events, EventEditor editor, EventCache cache, SeatGate gate,
            RosterRepository roster) {
        this.events = events;
        this.editor = editor;
        this.cache = cache;
        this.gate = gate;
        this.roster = roster;
    }

    /** 학생회 화면은 방금 바뀐 값이 보여야 하므로 캐시를 거치지 않는다. */
    List<EventView> list() {
        return events.findAllViews();
    }

    record Roster(EventView event, List<RosterRepository.Confirmed> registrations, List<RosterRepository.Waiting> waiting) {
    }

    Roster roster(int id) {
        return new Roster(view(id), roster.findConfirmed(id), roster.findWaiting(id));
    }

    /** 부하 시험용: 모든 신청을 지우고 정원을 다시 맞춘다. */
    void reset(int seats) {
        roster.reset(seats);
        cache.clear();
        gate.forgetAll();
    }

    EventView create(EventForm form) {
        Event saved = events.save(new Event(form)); // INSERT가 나가고, DB가 정한 번호가 saved에 채워진다
        return refreshed(saved.getId());
    }

    EventView update(int id, EventForm form) {
        editor.update(id, form);
        return refreshed(id);
    }

    EventView setClosed(int id, boolean closed) {
        editor.setClosed(id, closed);
        return refreshed(id);
    }

    void delete(int id) {
        editor.delete(id);
        forget(id);
    }

    private EventView refreshed(int id) {
        forget(id);
        return view(id);
    }

    private EventView view(int id) {
        return events.findView(id).orElseThrow(() -> new NotFoundException("없는 행사입니다"));
    }

    private void forget(int id) {
        cache.evict(id);
        gate.forget(id);
    }
}
