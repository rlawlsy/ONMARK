package com.onmark.registration;

import com.onmark.common.OnmarkProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/**
 * 비밀번호를 그대로 저장하지 않게 바꾼다. 4자리는 만 가지뿐이라 느린 해시를 써도 DB가 유출되면 금방 풀린다.
 * 그래서 DB 밖에 둔 비밀 키로 HMAC을 만든다.
 */
@Component
class PinHasher {

    private final SecretKeySpec key;

    PinHasher(OnmarkProperties props) {
        if (props.pinSecret() == null || props.pinSecret().length() < 16) {
            throw new IllegalStateException("PIN_SECRET(16자 이상)이 필요합니다");
        }
        this.key = new SecretKeySpec(props.pinSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    }

    String hash(int eventId, String studentId, String pin) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            byte[] bytes = mac.doFinal((eventId + ":" + studentId + ":" + pin).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
