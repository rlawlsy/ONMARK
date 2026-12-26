package com.onmark.event;

import com.onmark.common.ConflictException;
import com.onmark.common.NotFoundException;
import com.onmark.registration.WaitlistService;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 이미 있는 행사를 바꾸는 일. 셋 다 행사 줄을 잠그고 시작한다.
 *
 * <p>JPA는 바뀐 값만이 아니라 모든 열을 다시 쓴다. 잠그지 않으면 마감만 눌러도, 그 사이 신청으로 줄어든 남은 자리를
 * 읽어 온 옛 값으로 덮어쓴다.
 */
@Component
class EventEditor {

    private final EventRepository events;
    private final WaitlistService waitlist;

    EventEditor(EventRepository events, WaitlistService waitlist) {
        this.events = events;
        this.waitlist = waitlist;
    }

    @Transactional
    void update(int id, EventForm form) {
        Event event = lock(id);
        if (form.capacity() < event.taken()) {
            throw new ConflictException("이미 " + event.taken() + "명이 신청해 정원을 그보다 줄일 수 없습니다");
        }
        event.change(form);
        // JPA는 저장을 트랜잭션 끝으로 미룬다. 아래 SQL이 늘어난 자리를 보고 나눠 주도록 지금 보낸다.
        events.flush();
        waitlist.fillSeats(id, event.getRemaining());
    }

    @Transactional
    void setClosed(int id, boolean closed) {
        lock(id).setClosed(closed); // 저장을 따로 부르지 않아도 트랜잭션이 끝날 때 UPDATE가 나간다
    }

    /** 신청자가 있는 행사는 지우지 않는다. 실수로 명단을 잃지 않도록 마감만 할 수 있다. */
    @Transactional
    void delete(int id) {
        Event event = lock(id);
        if (waitlist.hasStudents(id)) {
            throw new ConflictException("신청자가 있는 행사는 지울 수 없습니다. 대신 마감하세요");
        }
        events.delete(event);
    }

    private Event lock(int id) {
        return events.findLocked(id).orElseThrow(() -> new NotFoundException("없는 행사입니다"));
    }
}
