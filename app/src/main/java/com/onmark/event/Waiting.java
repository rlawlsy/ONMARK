package com.onmark.event;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** 대기자. 지금은 행사마다 몇 명인지 셀 때만 쓴다. */
@Entity
@Table(name = "waitlist")
class Waiting {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private int eventId;

    protected Waiting() {
    }
}
