package com.onmark.common;

import java.net.InetAddress;
import java.net.UnknownHostException;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** application.yml의 onmark.* 값. */
@ConfigurationProperties("onmark")
public record OnmarkProperties(
        String instance, String version, boolean seedSample,
        boolean cacheEnabled, int cacheTtlSec, boolean redisGate,
        String pinSecret) {

    public OnmarkProperties {
        if (instance == null || instance.isBlank()) {
            instance = hostname();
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
