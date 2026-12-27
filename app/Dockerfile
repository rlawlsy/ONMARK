# 화면과 서버를 만들고, 실행에 필요한 것만 마지막 이미지에 담는다.
FROM node:24.24.0-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM eclipse-temurin:21.0.13.1_2-jdk-alpine AS server
WORKDIR /src
COPY gradlew build.gradle settings.gradle ./
COPY gradle ./gradle
RUN ./gradlew --no-daemon -q dependencies --configuration runtimeClasspath > /dev/null
COPY src/main ./src/main
# jar 하나를 앱과 라이브러리로 나눈다. 압축을 풀며 읽지 않아 빨리 켜지고, 아래 CDS도 쓸 수 있다.
RUN ./gradlew --no-daemon -q bootJar && java -Djarmode=tools -jar build/libs/onmark.jar extract --destination /out

FROM eclipse-temurin:21.0.13.1_2-jre-alpine
RUN apk upgrade --no-cache && adduser -D -H app
WORKDIR /app
COPY certs ./certs
COPY --from=web /src/public ./public
COPY --from=server /out ./
# 한 번 켰다 끄면서 읽은 클래스를 파일로 남겨 둔다(CDS). 켤 때마다 다시 읽고 검사하지 않아 시작이 빨라진다.
# 이때는 DB가 없으므로 DB를 찾는 일은 모두 끈다. 여기 적은 값은 이 줄에서만 쓰고 이미지에 남지 않는다.
RUN PIN_SECRET=only-for-image-build java -XX:ArchiveClassesAtExit=onmark.jsa -Dspring.context.exit=onRefresh -jar onmark.jar \
      --spring.flyway.enabled=false --spring.jpa.hibernate.ddl-auto=none --onmark.seed-sample=false \
      --spring.jpa.properties.hibernate.boot.allow_jdbc_metadata_access=false \
      --spring.jpa.database-platform=org.hibernate.dialect.PostgreSQLDialect > /dev/null && test -s onmark.jsa
ARG APP_VERSION=dev
# TOMCAT_DIR: 배포 환경은 파일을 쓸 수 없다. 정해 두지 않으면 Tomcat이 임시 폴더를 만들려다 켜지지 못한다.
ENV APP_VERSION=$APP_VERSION TOMCAT_DIR=/app WARMUP_SEC=10
USER app
EXPOSE 8080
# TieredStopAtLevel=1: 기계어로 바꾸는 일을 가볍게 끝낸다. CPU가 반 개뿐이라, 더 빠른 코드를 만들려다 신청이 밀린다.
CMD ["java", "-XX:TieredStopAtLevel=1", "-XX:SharedArchiveFile=onmark.jsa", "-XX:MaxRAMPercentage=50", "-jar", "onmark.jar"]
