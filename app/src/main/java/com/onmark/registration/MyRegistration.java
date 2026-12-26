package com.onmark.registration;

import java.time.Instant;

/** 내 신청 하나. status가 CONFIRMED면 ticketNo(번호표)가, WAITING이면 position(순번)이 있다. */
record MyRegistration(int eventId, String status, Integer ticketNo, Integer position, Instant createdAt,
        String title, String place, Instant heldAt) {
}
