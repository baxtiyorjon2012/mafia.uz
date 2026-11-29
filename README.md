# MAFIYA — qonli onlayn o'yin

6–10 kishi uchun qonli/qo'rqinchli dizayndagi mafiya o'yini. Ovozli chat PeerJS (WebRTC) orqali ishlaydi.

## Doimiy havola (GitHub Pages)

**https://baxtiyorjon2012.github.io/mafia.uz/**

GitHub Pages faqat statik fayllarni xizmat qilgani uchun o'yin mantig'i xona egasining brauzerida ishlaydi (`docs/js/host.js`), o'yinchilar bilan aloqa PeerJS DataChannel orqali yuboriladi. Xona egasi o'yin davomida sahifani ochiq tutishi kerak. Taklif havolasi avtomatik ravishda `https://baxtiyorjon2012.github.io/mafia.uz/?room=XXXXXX` ko'rinishida yaratiladi.

## Xususiyatlar

- Xona yaratish (6 belgili kod) va havola orqali qo'shilish (`?room=XXXXXX`)
- 6–10 o'yinchi chegarasi, xona egasi (host) boshqaruvi
- Yashirin rollar: mafiya (2 yoki 3), tinch fuqaro, ixtiyoriy komissar
- Har o'yinchiga **maxfiy missiya** (rolga qarab) va yakunda bajarilish holati (`✅`/`❌`)
- **Qon tangalari**: o'yin yakunida hisoblanadi (g'alaba +100, missiya +50, tirik qolish +20), brauzerda saqlanadi
- **Do'kon**: shlyapalar va yordamchi asboblar (detektiv linzasi — 2 tekshiruv, pichoq qin — mafiya ovozi ×2)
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

Tavsiya etiladigan usul — yuqoridagi GitHub Pages havolasi. Node.js serveri (`server.js`) faqat lokal ishlab chiqish/qadimiy sinov uchun qoldirilgan; unda qarorlar serverda qabul qilinadi.

Agar o'zingiz Node.js hostiga joylashtirmoqchi bo'lsangiz, `npm start` buyrug'i `PORT` muhit o'zgaruvchisini inobatga oladi.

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
server.js                  WebSocket o'yin serveri (lokal/Node host uchun)
docs/index.html          Barcha ekranlar
docs/css/horror.css      Qonli/qo'rqinchli dizayn
docs/js/host.js          Xona egasi brauzeridagi o'yin mantig'i (GitHub Pages)
docs/js/net.js           PeerJS DataChannel tarmog'i (GitHub Pages)
docs/js/app.js           UI va tarmoq mijozi
docs/js/voice.js         PeerJS ovozli chat
```

## Qoidalar

1. Xona egasi xona yaratadi, do'stlari kod yoki havola bilan qo'shiladi (6–10 kishi).
2. Sozlamada «Komissar qo'shish» yoqilishi mumkin (default o'chirilgan).
3. O'yin boshlanadi → roller yashirin tarqatiladi.
4. **Kecha:** mafiyalar bir kishini o'ldiradi; komissar bo'lsa bir kishining rolini tekshiradi. Hamma ovoz bergach yoki taymer tugagach natija chiqadi.
5. **Kunduz:** tiriklar gumonlanuvchiga ovoz beradi; ko'pchilik ovozi bilan chiqariladi va roli ochiladi.
6. Mafiya yo'q qilinsa — shahar yutadi. Mafiya soni tinchlarga tenglashsa — mafiya yutadi.
