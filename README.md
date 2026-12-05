# 🏙️ Gold Drop Bot — clean rewrite

Gold Drop **ONLY**. Firebase pool se number + OTP lekar official Gold Drop bot **@Bigcityofferbot** par claim karta hai — spare Telegram account (MTProto) se. Koi web run nahi, koi captcha nahi, koi Swiggy/World/Shop nahi.

## Flow (owner ka video flow)

1. `/start` → neeche hardcoded 4×2 keyboard: Status, Start All, Links, Logs, Hits, Settings, Stop All, Proxy
2. ▶️ Start All → Gold Drop offer → **🔥 Firebase pool se shuru karo** → Firebase URL add karo (ya Skip — 965 seed sources pehle se hain). Add karte hi us source ke **📱 Devices** (online/offline, real status) dikhte hain. URLs bulk me, .txt file se, ya chat me paste karke bhi add hote hain.
3. **📱 All Numbers** — pool ke saare numbers ek list me (✅ fresh / ♻️ used), wahi list jisse claim loop ek-ek karke number leta hai.
4. **🏙️ @Bigcityofferbot claim (auto)** → loop shuru (STOP-only, koi target nahi):
   - Pool se number ek-ek karke — saare sources try hote hain (pool cursor), just-added source pehle
   - `/start` → 💰 Claim Reward → number → CONNECTING… → OTP SENT → OTP (Firebase SMS inbox se khud, watermark ke saath) → claim result
   - TODAY LIMIT → Change Number dabakar agla number turant (attempt nahi gina jata)
   - Invalid OTP → ek retry (fresh OTP, same number), phir number chhod do
5. ⏹ Stop All → loop safe point par rukta hai

## Pro-X v3 pool (optional)

Pro-X v3 panel (`backend/routes/numbers.py`) ka Firebase-connect part port kiya gaya hai — service-account JWT (RS256, Node built-in `crypto`) → Google OAuth2 token → Realtime DB REST. Env vars:

| Var | Required | Notes |
|---|---|---|
| `FIREBASE_DB_URL` | ❌ | Pro-X panel ka Firebase DB URL |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | ❌ | Poora service-account JSON |
| `NUMBERS_FIREBASE_NODE` | ❌ | Default `prox_numbers` |

Env set ho to Pro-X source pool cursor me **sabse pehle** try hota hai (video flow — panel ke numbers pehle), OTP uske node ke `last_otp` se aata hai (watermark ke saath). Env na ho to source inactive rehta hai — URL pool waise hi chalta hai. UI me iske liye koi button/screen nahi hai (background only, sirf Status/Logs counts me dikhta hai).

## Setup

```bash
cp .env.example .env   # values bharo
npm install
npm start
```

### Env vars (Railway → Variables)

| Var | Required | Notes |
|---|---|---|
| `BOT_TOKEN` | ✅ | BotFather se |
| `OWNER_IDS` | ✅ | Sirf owner bot chala sakta hai |
| `TELEGRAM_API_ID` | spare login ke liye | my.telegram.org se API app. Env me set ho to bot chat me kabhi nahi maangega |
| `TELEGRAM_API_HASH` | spare login ke liye | same |
| `TELEGRAM_SESSION` | spare login ke liye | Login ke baad bot dega (Settings → Telegram Account → Session copy karo). Railway pe ye set karo taaki har deploy ke baad dobara login na karna pade |
| `BIGCITY_OFFER_BOT_USERNAME` | ❌ | Default `Bigcityofferbot` |
| `DATA_DIR` | ❌ | Default `data` |

## Railway (free) deploy

1. **Pehle purana service band karo** — same `BOT_TOKEN` se do bot chalenge to Telegram 409 Conflict dega (polling ladegi). Purana Railway service delete/stop karo, phir naya deploy karo.
2. Repo connect karo → service banao → Variables me upar wali env vars daalo → Deploy.
3. Bot par `/start` → ⚙️ Settings → 👤 Telegram Account → ➕ Add Telegram Account → spare phone + login code (+ 2FA ho to password).
4. Login ke baad **Session copy karo** → `TELEGRAM_SESSION` env var me daalo → Redeploy. Ab har deploy ke baad login bana rahega.

Dockerfile included hai (`node:22-slim`, koi native build nahi — `better-sqlite3` nahi hai, isliye `make`/`g++` ki zaroorat nahi).

## Spare account notes

- Sirf **spare/faltu** Telegram account use karo — main account nahi.
- Session string = poora account access. GitHub/chat me mat bhejo. Bot sirf owner ki private chat me, uske apne tap par, copy karne ke liye dikhata hai.
- Login code Telegram SMS/app par aata hai — `forceSMS` on hai, par server kabhi app par bhej sakta hai; code wahin se padh kar bhejo.

## Kya nahi hai (jaan-boojh kar)

- Web Gold Drop run / NoCaptchaAI — is flow me captcha hai hi nahi
- Swiggy batch, World Bot, Hermes/Hathi OTP system, shop/stock, buying
- Koi hardcoded key/token — sab env se

## Tests

```bash
npm test
```

Bridge screen recognition, pool cursor iteration, OTP provider, Pro-X Firebase connect (JWT/token/pool/OTP, mocked), devices view, All Numbers list, chat-paste/TXT add (mocked data — koi asli number/OTP tests me nahi).
