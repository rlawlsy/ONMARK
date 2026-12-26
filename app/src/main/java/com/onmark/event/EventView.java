package com.onmark.event;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;

/** 화면에 보내는 행사. 엔티티를 그대로 내보내지 않아, 표가 바뀌어도 API 모양은 그대로다. */
public record EventView(
        int id, String title, String place, Instant heldAt, int capacity, int remaining,
        Instant opensAt, Instant closedAt, int waitLimit, long waiting,
        @JsonInclude(JsonInclude.Include.NON_NULL) String description) {

    /** 목록용. 몇 초마다 다시 받는 응답이라 긴 설명은 뺀다. */
    public EventView(int id, String title, String place, Instant heldAt, int capacity, int remaining,
            Instant opensAt, Instant closedAt, int waitLimit, long waiting) {
        this(id, title, place, heldAt, capacity, remaining, opensAt, closedAt, waitLimit, waiting, null);
    }
}
