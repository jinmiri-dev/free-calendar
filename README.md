# 무료달력

은행, 우체국, 공공기관, 이벤트에서 무료로 나눠 주는 새해 달력 소식을 한 달력에 모으는 사이트입니다.

사이트: https://jinmiri-dev.github.io/free-calendar/

## 움직이는 방식

GitHub Actions 가 두 시간마다 `scripts/update.mjs` 를 돌리도록 예약해 두었습니다. GitHub 예약 실행은 밀리거나 건너뛰는 일이 잦아서 실제 수집은 하루 한두 번인 날도 있습니다.

1. 구글 뉴스 검색(RSS)과 디시인사이드 통합검색에서 달력 글의 제목과 링크를 모읍니다.
2. 제목의 낱말로 기관, 지역, 종류(배부 소식, 품귀·소진, 받았다는 글)를 붙여 `data/items.json` 에 쌓습니다.
3. `제보` 라벨이 붙은 이슈를 읽어 `data/reports.json` 을 만듭니다.
4. 캘린더 구독 파일(`feeds/*.ics`)을 만들고 GitHub Pages 에 올립니다.
5. 지켜보는 기관과 지역에 새 소식이 있으면 `알림` 라벨 이슈를 하루 한 건 올립니다. 저장소 주인은 GitHub 메일과 앱 푸시로 받습니다.

## 손으로 고치는 파일

- `data/institutions.json`: 기관 목록, 검색어, 지역 낱말, 알림 대상(`alerts.watch`, `alerts.regions`).
- `data/manual.json`: 원문을 읽고 확인한 일정과 사실. 날짜가 있으면 달력과 캘린더 구독에 들어갑니다.

## 사이트 안 제보 켜기 (Firebase)

방문자가 로그인 없이 "어느 지점에 달력이 있었다"를 올리는 기능입니다. 제보는 Firestore 에 쌓이고, 사이트가 1분마다 다시 읽습니다. 설정 전에는 제보 버튼이 GitHub 이슈 양식으로 넘어갑니다.

1. https://console.firebase.google.com 에서 프로젝트를 만듭니다(Google 애널리틱스는 꺼도 됩니다).
2. 빌드 > Firestore Database 에서 데이터베이스를 만듭니다. 위치는 서울(asia-northeast3), 모드는 프로덕션.
3. 규칙 탭에 이 저장소의 `firestore.rules` 내용을 붙여 넣고 게시합니다. 누구나 읽고 새 글을 올릴 수 있지만 고치거나 지울 수는 없는 규칙입니다.
4. `data/institutions.json` 의 `firebase.projectId` 에 프로젝트 ID 를 넣습니다. `apiKey` 는 비워 둬도 됩니다.

이상한 제보는 Firebase 콘솔의 Firestore > reports 에서 그 문서를 지우면 사이트에서도 사라집니다. 링크, 전화번호, 욕설이 든 글은 올릴 때와 보여 줄 때 두 번 걸러집니다. 부산 지역 제보가 새로 올라오면 다음 수집 때 알림 글에 함께 실립니다.

## 네이버 블로그·카페 글 (꺼 둠)

네이버는 검색 화면 수집을 막고 있어 공식 검색 API 로만 받을 수 있습니다. 2026년 12월에 확인해 보니 검색 API 가 네이버 클라우드의 NAVER API HUB 로 옮겨 갔고, "한시적 무료"이며 콘솔을 쓰려면 결제수단을 등록해야 하는 것으로 보여 켜지 않았습니다.

나중에 켜려면 `scripts/update.mjs` 의 `collectNaver` 를 새 주소(`https://naverapihub.apigw.ntruss.com/search/v1/blog`)와 새 헤더(`X-NCP-APIGW-API-KEY-ID`, `X-NCP-APIGW-API-KEY`)에 맞게 고쳐야 합니다. 지금 코드는 예전 개발자 센터 주소를 부르므로 새 키로는 동작하지 않습니다. 약관의 보관 기간 조항도 먼저 확인해야 합니다.

당근은 자동 수집을 명시적으로 막고 있어 넣지 않았습니다.

## 내 컴퓨터에서

```
npm test
npm run update
npm run serve
```
