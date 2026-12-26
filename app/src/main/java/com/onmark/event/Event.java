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
        this.title = form.title();
        this.place = form.place();
        this.description = form.description();
        this.heldAt = form.heldAt();
        this.opensAt = form.opensAt();
        this.waitLimit = form.waitLimit();
        this.capacity = form.capacity();
        this.remaining = form.capacity();
    }

    Integer getId() {
        return id;
    }
}
