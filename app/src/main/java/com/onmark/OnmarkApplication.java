package com.onmark;

import java.security.Security;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.scheduling.annotation.EnableScheduling;

/** 온마크(Onmark) — 학생회 행사 선착순 신청 서비스. */
@SpringBootApplication
@ConfigurationPropertiesScan
@EnableScheduling
public class OnmarkApplication {

    public static void main(String[] args) {
        // DB나 Redis가 예비로 넘어가면 같은 주소가 새 서버를 가리킨다. Java는 주소를 30초 기억하므로 줄인다.
        Security.setProperty("networkaddress.cache.ttl", "5");
        SpringApplication.run(OnmarkApplication.class, args);
    }
}
