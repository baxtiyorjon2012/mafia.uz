# MAFIYA — qonli onlayn o'yin

6–10 kishi uchun qonli/qo'rqinchli dizayndagi mafiya o'yini. Ovozli chat PeerJS (WebRTC) orqali ishlaydi.

## Xususiyatlar

- Xona yaratish (6 belgili kod) va havola orqali qo'shilish (`?room=XXXXXX`)
- 6–10 o'yinchi chegarasi, xona egasi (host) boshqaruvi
- Yashirin rollar: mafiya (2 yoki 3), tinch fuqaro, ixtiyoriy komissar
- Kecha (yashirin o'ldirish / tekshirish) va kunduz (ovoz berish) fazalari
- Faza taymeri va host tomonidan majburiy yakunlash
- G'alaba shartlari: barcha mafiyalar tutulsa — shahar; mafiyalar soni tinchlarga teng bo'lsa — mafiya
- Barcha o'yinchilar uchun mikrofon, ovoz balandligi, "gapirayotgan" indikatori
- Rollarga mos qiyofa rasmlari: mafiya, oddiy fermer, to'pponchali komissar — **har o'yinda random variant**
- O'yin zalida kechasi oy va yulduzlar, kunduzi aylanadigan quyosh
- Qonli CSS atmosferasi: tomchilar, tuman, miltillash, glitch, heartbeat animatsiyalari (oq skan chiziqlari yo'q)

## Lokal ishga tushirish

```bash
npm install
npm start
```

Brauzerda oching: http://localhost:3000

Sinov uchun bir nechta brauzer oynasida (yoki turli profilda) ochib, 6 kishi qo'shilib o'ynang.

> **Eslatma:** `localhost` xavfsiz kontekst hisoblanadi, shuning uchun mikrofon ishlaydi. LAN orqali `http://192.168.x.x:3000` manzilida mikrofon ishlamaydi — HTTPS kerak. Internetga joylashtirganda bu muammo yo'q.

## Internetga joylashtirish

Loyiha oddiy Node.js serveri. `npm start` buyrug'i `PORT` muhit o'zgaruvchisini inobatga oladi.

**Render:**
- New → Web Service → repository ni ulang
- Build Command: `npm install`
- Start Command: `npm start`
- Node versiyasi: 18+

**Railway / Fly.io:** avtomatik tarzda `npm start` ni ishlatadi, `PORT` ni o'zi beradi.

Taklif havolalari default ravishda `https://mafia.uz/?room=XXXXXX` ko'rinishida yaratiladi. Boshqa domen uchun `PUBLIC_URL` muhit o'zgaruvchisini bering, masalan `PUBLIC_URL=https://mening-mafiyam.uz`. Sloven (lokal) sinov uchun: `PUBLIC_URL=http://localhost:3000 npm start`.

Ovoz uchun PeerJS ning bepul cloud signaling serveri ishlatiladi. Qattiq korporativ tarmoqlarda (symmetric NAT) qo'shimcha TURN server talab qilinishi mumkin — buning uchun `VoiceChat` da `Peer` ga `config ICE servers` qo'shish kerak.

## Fayl tuzilma

```
server.js                  WebSocket o'yin serveri (serverda qaror qabul qilinadi)
public/index.html          Barcha ekranlar
public/css/horror.css      Qonli/qo'rqinchli dizayn
public/js/app.js           UI va WebSocket mijozi
public/js/voice.js         PeerJS ovozli chat
```

## Qoidalar

1. Xona egasi xona yaratadi, do'stlari kod yoki havola bilan qo'shiladi (6–10 kishi).
2. Sozlamada «Komissar qo'shish» yoqilishi mumkin (default o'chirilgan).
3. O'yin boshlanadi → roller yashirin tarqatiladi.
4. **Kecha:** mafiyalar bir kishini o'ldiradi; komissar bo'lsa bir kishining rolini tekshiradi. Hamma ovoz bergach yoki taymer tugagach natija chiqadi.
5. **Kunduz:** tiriklar gumonlanuvchiga ovoz beradi; ko'pchilik ovozi bilan chiqariladi va roli ochiladi.
6. Mafiya yo'q qilinsa — shahar yutadi. Mafiya soni tinchlarga tenglashsa — mafiya yutadi.
