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
}
