package com.onmark.event;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** 행사. 열 이름(held_at 등)은 Spring이 필드 이름(heldAt)에서 만들어 준다. */
@Entity
@Table(name = "events")
class Event {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Integer id;

    private String title;
    private String place;
    private String description;
    private Instant heldAt;
    private int capacity;
    private int remaining;
    private Instant opensAt;
    private Instant closedAt;
    private int waitLimit;
    private int issued;

    protected Event() { // JPA가 객체를 만들 때 쓴다
    }

    /** 새 행사. 처음에는 남은 자리가 정원과 같다. */
    Event(EventForm form) {
        change(form);
    }

    /** 정원이 바뀌면 이미 신청한 사람을 뺀 만큼이 남은 자리가 된다. */
    void change(EventForm form) {
        int taken = taken();
        this.title = form.title();
        this.place = form.place();
        this.description = form.description();
        this.heldAt = form.heldAt();
        this.opensAt = form.opensAt();
        this.waitLimit = form.waitLimit();
        this.capacity = form.capacity();
        this.remaining = form.capacity() - taken;
    }

    /** 이미 신청한 사람 수. */
    int taken() {
        return capacity - remaining;
    }

    /** 마감하거나 다시 연다. 이미 마감했으면 처음 마감한 시각을 그대로 둔다. */
    void setClosed(boolean closed) {
        if (!closed) {
            closedAt = null;
        } else if (closedAt == null) {
            closedAt = Instant.now();
        }
    }

    Integer getId() {
        return id;
    }

    int getRemaining() {
        return remaining;
    }
}
