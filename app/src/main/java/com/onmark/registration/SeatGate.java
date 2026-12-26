package com.onmark.registration;

import com.onmark.common.OnmarkProperties;
import com.onmark.common.RedisStatus;
import com.onmark.common.SingleFlight;
import com.onmark.registration.RegistrationRepository.SeatInfo;
import com.onmark.registration.RegistrationResult.Code;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

/**
 * DB 앞의 문지기. Redis의 seats:행사번호(대기는 waits:)에 남은 자리 수를 적어 두고, 여기서 하나를 줄인 사람만 DB로 보낸다.
 * 최종 판정은 DB가 한다. 이 숫자는 10초마다 사라지고 DB 값으로 다시 채워지므로, 서버가 자리를 줄인 채 죽어도
 * 곧 맞춰진다.
 */
@Component
public class SeatGate {

    private static final Logger log = LoggerFactory.getLogger(SeatGate.class);

    /** 확인하고 줄이기를 한 번에 한다. 받을 수 없는 행사는 숫자 대신 이유(NOT_OPEN, CLOSED)가 적혀 있다. */
    private static final RedisScript<String> TAKE = RedisScript.of("""
            local v = redis.call('GET', KEYS[1])
            if not v then return 'EMPTY' end
            local n = tonumber(v)
            if not n then return v end
            if n <= 0 then return ARGV[1] end
            redis.call('DECR', KEYS[1])
            return 'OK'""", String.class);

    /** 그 사이 숫자가 사라졌으면 두고, 있을 때만 하나 늘린다. */
    private static final RedisScript<Long> GIVE_BACK = RedisScript.of("""
            local v = redis.call('GET', KEYS[1])
            if v and tonumber(v) then redis.call('INCR', KEYS[1]) end
            return 1""", Long.class);

    private final StringRedisTemplate redis;
    private final RedisStatus redisStatus;
    private final SingleFlight singleFlight;
    private final RegistrationRepository registrations;
    private final boolean enabled;
    private final Duration ttl;

    SeatGate(StringRedisTemplate redis, RedisStatus redisStatus, SingleFlight singleFlight,
            RegistrationRepository registrations, OnmarkProperties props) {
        this.redis = redis;
        this.redisStatus = redisStatus;
        this.singleFlight = singleFlight;
        this.registrations = registrations;
        this.enabled = props.redisGate();
        this.ttl = Duration.ofSeconds(props.seatTtlSec());
    }

    /** Redis가 죽어 있으면 문지기 없이 DB로 간다. */
    boolean isOpen() {
        return enabled && redisStatus.isReady();
    }

    /** 자리를 하나 잡는다. OK가 아니면 거절 이유다. */
    Code take(SeatKind kind, int eventId) {
        String key = kind.prefix + eventId;
        for (int i = 0; i < 3; i++) {
            String answer = redis.execute(TAKE, List.of(key), kind.full.name());
            if (!answer.equals("EMPTY")) {
                return Code.valueOf(answer);
            }
            // 숫자가 없으면 DB에서 읽어 채우고 다시 한다. 동시에 여럿이 와도 한 명만 읽는다.
            boolean exists = singleFlight.run(key, () -> fill(kind, eventId));
            if (!exists) {
                return Code.NOT_FOUND;
            }
        }
        return Code.OK; // 숫자가 계속 사라지면 DB 판정에 맡긴다
    }

    /** 잡았던 자리를 돌려준다. 실패해도 ttl이 지나면 DB 값으로 맞춰진다. */
    void giveBack(SeatKind kind, int eventId) {
        try {
            redis.execute(GIVE_BACK, List.of(kind.prefix + eventId));
        } catch (DataAccessException e) {
            log.warn("give_back_fail: {}", e.getMessage());
        }
    }

    /** 행사가 바뀌면 적어 둔 숫자를 지운다. 다음 신청이 DB에서 새로 읽어 채운다. */
    public void forget(int eventId) {
        if (!isOpen()) {
            return;
        }
        try {
            redis.delete(List.of(SeatKind.SEATS.prefix + eventId, SeatKind.WAITS.prefix + eventId));
        } catch (DataAccessException e) {
            log.warn("forget_fail: {}", e.getMessage());
        }
    }

    /** 모든 행사의 숫자를 지운다. 부하 시험 초기화에만 쓴다(KEYS는 Redis 전체를 훑는다). */
    public void forgetAll() {
        if (redisStatus.isReady()) {
            for (SeatKind kind : SeatKind.values()) {
                redis.delete(redis.keys(kind.prefix + "*"));
            }
        }
    }

    private boolean fill(SeatKind kind, int eventId) {
        Optional<SeatInfo> found = registrations.findSeatInfo(eventId);
        if (found.isEmpty()) {
            return false;
        }
        SeatInfo info = found.get();
        String value = String.valueOf(kind == SeatKind.SEATS ? info.remaining() : info.waitable());
        Duration keep = ttl;
        if (info.closed()) {
            value = Code.CLOSED.name();
        } else if (info.opensInMs() > 0) {
            value = Code.NOT_OPEN.name();
            // 오픈 전 표시는 오픈 시각까지만 남겨, 열리는 순간 자리 수로 바뀌게 한다.
            keep = Duration.ofMillis(Math.min(info.opensInMs(), ttl.toMillis()));
        }
        redis.opsForValue().setIfAbsent(kind.prefix + eventId, value, keep);
        return true;
    }
}
