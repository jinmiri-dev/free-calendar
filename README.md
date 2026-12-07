# 무료달력

은행, 우체국, 공공기관, 이벤트에서 무료로 나눠 주는 새해 달력 소식을 한 달력에 모으는 사이트입니다.

사이트: https://jinmiri-dev.github.io/free-calendar/

## 움직이는 방식

GitHub Actions 가 두 시간마다 `scripts/update.mjs` 를 돌립니다.

1. 구글 뉴스 검색(RSS)과 디시인사이드 통합검색에서 달력 글의 제목과 링크를 모읍니다.
2. 제목의 낱말로 기관, 지역, 종류(배부 소식, 품귀·소진, 받았다는 글)를 붙여 `data/items.json` 에 쌓습니다.
3. `제보` 라벨이 붙은 이슈를 읽어 `data/reports.json` 을 만듭니다.
4. 캘린더 구독 파일(`feeds/*.ics`)을 만들고 GitHub Pages 에 올립니다.
5. 지켜보는 기관과 지역에 새 소식이 있으면 `알림` 라벨 이슈를 하루 한 건 올립니다. 저장소 주인은 GitHub 메일과 앱 푸시로 받습니다.

## 손으로 고치는 파일

- `data/institutions.json`: 기관 목록, 검색어, 지역 낱말, 알림 대상(`alerts.watch`, `alerts.regions`).
- `data/manual.json`: 원문을 읽고 확인한 일정과 사실. 날짜가 있으면 달력과 캘린더 구독에 들어갑니다.

## 네이버 블로그·카페 글 켜기

네이버는 검색 화면 수집을 막고 있어 공식 검색 API 로만 받습니다.

1. https://developers.naver.com/apps 에서 애플리케이션을 등록하고 "검색" API 를 고릅니다.
2. 저장소 Settings > Secrets and variables > Actions 에 `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` 을 넣습니다.

당근은 자동 수집을 명시적으로 막고 있어 넣지 않았습니다.

## 내 컴퓨터에서

```
npm test
npm run update
npm run serve
```
