package com.onmark.common;

/** 요청은 올바르지만 지금 상태에서는 할 수 없는 일. 409로 답한다. */
public class ConflictException extends RuntimeException {

    public ConflictException(String message) {
        super(message);
    }
}
