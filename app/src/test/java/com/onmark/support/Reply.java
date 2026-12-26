package com.onmark.support;

import java.net.http.HttpHeaders;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import tools.jackson.databind.JsonNode;

/** 서버의 답 하나. */
public record Reply(int status, JsonNode body, HttpHeaders headers) {

    /** 신청 결과(OK, SOLD_OUT 등). 오류로 답했으면 "HTTP 503"처럼 적는다. */
    public String result() {
        return body.has("result") ? body.get("result").asString() : "HTTP " + status;
    }

    /** 결과별 개수: {OK=50, SOLD_OUT=250} */
    public static Map<String, Integer> tally(List<Reply> replies) {
        Map<String, Integer> counts = new TreeMap<>();
        replies.forEach(r -> counts.merge(r.result(), 1, Integer::sum));
        return counts;
    }
}
