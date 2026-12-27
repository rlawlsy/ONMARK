package com.onmark.common;

import java.net.InetAddress;
import java.net.UnknownHostException;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** application.yml의 onmark.* 값. */
@ConfigurationProperties("onmark")
public record OnmarkProperties(
        String instance, String version, boolean seedSample,
        boolean cacheEnabled, int cacheTtlSec, boolean redisGate, int seatTtlSec,
        String adminToken, String pinSecret, int pinMaxFails, int pinWindowSec, int warmupSec) {

    public OnmarkProperties {
        if (instance == null || instance.isBlank()) {
            instance = hostname();
        }
        // DB에 붙기 전에 확인한다. 늦게 확인하면 DB를 기다리는 동안 설정 실수가 드러나지 않는다.
        if (pinSecret == null || pinSecret.length() < 16) {
            throw new IllegalStateException("PIN_SECRET(16자 이상)이 필요합니다");
        }
    }

    private static String hostname() {
        try {
            return InetAddress.getLocalHost().getHostName();
        } catch (UnknownHostException e) {
            return "unknown";
        }
    }
}
