package com.onmark.common;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/** 컨트롤러에서 난 예외를 응답으로 바꾸는 한 곳. */
@RestControllerAdvice
class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(NotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    Map<String, String> notFound(NotFoundException e) {
        return Map.of("error", e.getMessage());
    }

    @ExceptionHandler(BadRequestException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, String> badRequest(BadRequestException e) {
        return Map.of("error", e.getMessage());
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, String> badJson() {
        return Map.of("error", "JSON 형식이 아닙니다");
    }

    @ExceptionHandler(BodyLimit.TooLargeException.class)
    @ResponseStatus(HttpStatus.CONTENT_TOO_LARGE)
    Map<String, String> tooLarge() {
        return Map.of("error", "요청이 너무 큽니다");
    }

    @ExceptionHandler({NoResourceFoundException.class, HttpRequestMethodNotSupportedException.class})
    @ResponseStatus(HttpStatus.NOT_FOUND)
    Map<String, String> noRoute() {
        return Map.of("error", "not_found");
    }

    /** 나머지는 대부분 DB 장애다. 자세한 내용은 기록에만 남긴다. */
    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.SERVICE_UNAVAILABLE)
    Map<String, String> unavailable(Exception e, HttpServletRequest req) {
        log.atError().addKeyValue("path", req.getRequestURI()).addKeyValue("msg", e.toString()).log("request_error");
        return Map.of("error", "unavailable");
    }
}
