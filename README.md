# 우리반 사진전시관

그림 도구로 그리거나 사진을 올려 전시하고, 관람하면서 별점을 주는 학급 웹앱입니다.

- 스택: Node.js(Express) · Supabase(Postgres + Storage) · GitHub · Render
- 계정: 최고관리자(전시관 관리) / 학생 (비밀번호는 DB에 해시로 저장됩니다)

## 전시 진행 순서
1. 최고관리자가 전시관 이름과 그림 시간(분)을 정합니다.
2. 그림 시간 동안 학생은 그림 도구로 그리거나 사진을 올립니다. 다시 제출하면 이전 작품이 바뀝니다.
3. 그림 시간이 끝나면 전시관을 1분 30초 동안 보며 별점(1~5점)을 줍니다. 내 작품에는 줄 수 없습니다.
4. 관람이 끝나면 결과가 나옵니다. 평균 별점 순으로 등수를 매기고, 같으면 별점을 준 사람 수가 많은 쪽이 위입니다.

## 실행 방법 (로컬)

```bash
npm install
export SUPABASE_URL=https://<프로젝트>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<service_role 키>
export JWT_SECRET=<긴 임의 문자열>
npm start
```

## 환경변수

| 이름 | 설명 |
| --- | --- |
| `SUPABASE_URL` | Supabase 프로젝트 URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase 대시보드 Settings → API Keys의 service_role 키 (서버에서만 사용, 공개 금지) |
| `JWT_SECRET` | 로그인 토큰 서명용 임의 문자열 |
| `PORT` | 선택 사항, 기본 3000 |

## 데이터베이스
`db/schema.sql`에 테이블과 로그인 함수, 사진 저장소(`artworks` 버킷)가 정의되어 있습니다.
계정 정보는 저장소에 넣지 않았습니다. 계정은 DB에서 직접 추가하고, 비밀번호는 `crypt()`로 해시해 저장합니다.
