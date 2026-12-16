# AI에게 묻기 서버

앱의 「AI 질문」 버튼이 이 작은 서버에 물어보고, 서버가 Claude에게 대신 물어봐요.
API 키는 이 서버(Cloudflare 비밀값)에만 있고 앱에는 없어요.

## 한 번만 하면 되는 준비 (노트북에서)

1. Claude API 키 만들기: https://platform.claude.com → API Keys → Create Key (결제 수단 등록 필요)
2. Cloudflare 무료 계정 만들기: https://dash.cloudflare.com/sign-up
3. 이 폴더에서:

```
cd ai-worker
npm install
npx wrangler login                          # 브라우저로 Cloudflare 로그인
npx wrangler secret put ANTHROPIC_API_KEY   # 1번에서 만든 키 붙여 넣기
npx wrangler secret put APP_PASS            # 앱에서 쓸 비밀번호 아무거나 (예: 긴 영어+숫자)
npx wrangler deploy                         # 끝나면 https://toeic-words-ai.<이름>.workers.dev 주소가 나옴
```

4. 앱 홈 → 「AI에게 묻기 설정」에 그 주소와 APP_PASS 를 넣고 저장.
   기기 동기화를 켜 두면 다른 기기에도 자동으로 들어가요.

## 알아 두기

- 질문할 때마다 Claude API 요금이 조금씩 나가요. https://platform.claude.com 에서 사용량과 월 한도를 정할 수 있어요.
- 앱 주소(https://cttmin.github.io)에서 온 요청만 받고, 비밀번호가 맞아야 답해요.
- 비밀번호를 바꾸려면 `npx wrangler secret put APP_PASS` 를 다시 하고 앱 설정도 바꿔요.
