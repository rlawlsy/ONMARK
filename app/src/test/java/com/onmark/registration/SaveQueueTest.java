package com.onmark.registration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.onmark.support.TestEnv;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

/** 저장 차례가 온 순서대로 오고, 오류가 나도 차례가 사라지지 않는지 본다. */
class SaveQueueTest {

    @Test
    void 온_순서대로_저장한다() throws InterruptedException {
        SaveQueue queue = new SaveQueue(1, 10_000);
        CountDownLatch hold = new CountDownLatch(1);
        List<Integer> saved = Collections.synchronizedList(new ArrayList<>());
        List<Thread> people = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            int no = i;
            people.add(Thread.startVirtualThread(() -> queue.inOrder(() -> {
                if (no == 0) {
                    awaitQuietly(hold); // 나머지가 모두 줄을 설 때까지 첫 사람이 자리를 쥐고 있다
                }
                return saved.add(no);
            })));
            TestEnv.sleep(20);
        }
        hold.countDown();
        for (Thread person : people) {
            person.join();
        }
        assertThat(saved).isEqualTo(IntStream.range(0, 20).boxed().toList());
    }

    @Test
    void 저장이_실패해도_다음_사람의_차례가_온다() {
        SaveQueue queue = new SaveQueue(1, 200);
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> queue.inOrder(() -> {
                throw new IllegalArgumentException("DB 오류");
            })).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(queue.<String>inOrder(() -> "저장")).isEqualTo("저장");
    }

    @Test
    void 차례가_제때_오지_않으면_그만_기다린다() {
        SaveQueue queue = new SaveQueue(1, 200);
        queue.inOrder(() -> {
            assertThatThrownBy(() -> queue.inOrder(() -> "저장")).hasMessageContaining("200ms 안에");
            return null;
        });
        assertThat(queue.<String>inOrder(() -> "저장")).isEqualTo("저장"); // 포기한 사람이 차례를 가져가지 않았다
    }

    private static void awaitQuietly(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }
}
