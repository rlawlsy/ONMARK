package com.onmark.event;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;

/** 학생회가 행사를 만들거나 고칠 때 보내는 값. 컨트롤러의 @Valid가 아래 규칙을 확인하고, 어기면 400으로 답한다. */
record EventForm(
        @Size(min = 1, max = 60, message = "행사 이름은 1~60자로 입력하세요") String title,
        @Size(max = 60, message = "장소는 60자까지 입력할 수 있습니다") String place,
        @Size(max = 1000, message = "설명은 1,000자까지 입력할 수 있습니다") String description,
        @NotNull(message = CAPACITY) @Min(value = 1, message = CAPACITY) @Max(value = 10_000, message = CAPACITY) Integer capacity,
        @Min(value = 0, message = WAIT_LIMIT) @Max(value = 10_000, message = WAIT_LIMIT) Integer waitLimit,
        @NotNull(message = "오픈 시각을 입력하세요") Instant opensAt,
        Instant heldAt) {

    private static final String CAPACITY = "정원은 1~10,000명으로 입력하세요";
    private static final String WAIT_LIMIT = "대기 인원은 0~10,000명으로 입력하세요";

    /** 앞뒤 빈칸을 떼고, 안 보낸 값은 기본값으로 채운다. 규칙은 이 다음에 확인된다. */
    EventForm {
        title = title == null ? "" : title.strip();
        place = place == null ? "" : place.strip();
        description = description == null ? "" : description.strip();
        waitLimit = waitLimit == null ? 0 : waitLimit;
    }
}
