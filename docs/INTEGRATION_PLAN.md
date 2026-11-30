# طرح ادغام — بخش «درسنامه آموزشی» در «دوزبانه»

> فاز ۰ (شناسایی) · ۲۰۲۶-۱۱-۳۰ · شاخهٔ `feature/study-lessons` (از `feat/cover-studio` = آخرین کار)
> اسناد مرجع: [study-lessons/PRD.md](study-lessons/PRD.md) · [study-lessons/BRAND_GUIDE.md](study-lessons/BRAND_GUIDE.md) ·
> [study-lessons/SUPER_PROMPT.md](study-lessons/SUPER_PROMPT.md)
>
> این سند **پیشنهاد** است و پس از تأیید مالک اجرا می‌شود. تصمیم‌های بیرون از اسناد در `docs/DECISIONS.md`
> (ADR-049) ثبت شده‌اند.

---

## ۱. یافته‌ها — «دوزبانه» امروز چیست

| موضوع | یافته |
|---|---|
| نوع برنامه | **برنامهٔ وب محلی**، نه Electron/Tauri. سرور Fastify روی همین کامپیوتر + رابط React در مرورگر. آیکن «دوزبانه» روی دسکتاپ `start.cmd` را اجرا می‌کند ← `scripts/start.mjs` ← نسخهٔ ساخته‌شدهٔ وب روی `http://localhost:8787` |
| زبان و فریم‌ورک | TypeScript؛ Node ‎≥22.22، pnpm 10.33 (monorepo). وب: React 19، Vite 8، React Router 8، TanStack Query، Zustand، Radix، Tailwind 4، i18next. سرور: Fastify 5، SQLite (better-sqlite3 + Drizzle)، zod 4 |
| بسته‌ها | `apps/web` · `apps/api` · `packages/{ai, core, pdf, text, shared, cover}` · `prompts/` |
| اجرا | `pnpm dev` (API ‏8787 + وب 5173) یا آیکن دسکتاپ (فقط 8787). هر دو با هم نه |
| آزمون‌ها | `pnpm lint` ✓ · `pnpm typecheck` ✓ · `pnpm test` ✓ **۷۴۴ آزمون در ۵۸ فایل** · `pnpm e2e` (Playwright، ۵۷ آزمون؛ روی این PC با `PW_WEB_PORT=4273`) |
| منو و مسیرها | منوی سراسری ندارد. خانه = «کتابخانه» (`/`) با سربرگی که فقط «تنظیمات» دارد؛ بقیه صفحه‌ها مسیرهای `/books/:id/...` هستند (`apps/web/src/app/App.tsx`) |
| موتور هوش مصنوعی | لایهٔ مشترک `packages/ai`: هر «کار» (task) یک spec با اسکیمای zod، پرامپت در `prompts/`، اعتبارسنجی و یک دور اصلاح دارد؛ موتورها: `claude_code` (برنامهٔ `claude` روی همین PC، بدون کلید، با اشتراک Claude)، `agent` (دستی)، `gemini`، `openrouter`، `ollama`، `mock` |
| تنظیمات فعلی مالک | ترجمه با **Claude Code (sonnet)**؛ «دستیار» (مدرس و خلاصه) با **Ollama qwen3:14b**؛ Gemini و OpenRouter هم وصل‌اند |
| کلیدها | رمزشده در `app_settings` داخل `data/app.db` با `data/secret.key` (ADR-026)؛ فقط سرور می‌بیند |
| **خواندن تصویر** | **امروز نه.** پیام‌ها فقط متن‌اند (`ChatMessage.content: string`). مدل‌های Claude و Gemini خودشان تصویر می‌خوانند؛ با یک تغییر کوچک در لایهٔ موتور ممکن است (بخش ۵). Ollama qwen3:14b تصویر نمی‌خواند |
| محدودیت طول | Claude Code: هر فراخوانی تا ۱۰ دقیقه و بدون سقف کوچک خروجی؛ OpenAI-compatible‌ها با `maxTokens`. چون پاسخ‌ها اعتبارسنجی می‌شوند، درس **بخش‌به‌بخش** ساخته می‌شود |
| صدا (TTS) | شش منبع برای کتاب صوتی فارسی: `browser`، `piper`، `voicestudio`، `azure`، `google`، `openai` (ADR-041/047). **Edge TTS و SAPI وجود ندارند** |
| صداهای ویندوز روی این PC | فقط انگلیسی: David، Zira، Mark. **صدای فرانسوی یا آلمانی نصب نیست** |
| PDF ← تصویر | موجود: pdf.js 6 + `@napi-rs/canvas` (برای OCR و تصویر شکل‌ها؛ `packages/pdf/src/ocr.ts`، `figure-images.ts`) |
| OCR | tesseract.js 7 با دادهٔ `eng` و `fas`. فرانسوی و آلمانی **ندارد** |
| ساخت PDF | Edge نصب‌شده + playwright-core (ADR-046). همین برای PDF درسنامه به کار می‌رود |
| خروجی آفلاین | خروجی «تک‌فایل HTML» برای موبایل هست (ADR-032) — الگوی خوب برای خروجی وب‌سایت درسنامه |
| سیستم طراحی | توکن‌های CSS در `apps/web/src/styles/tokens.css` (کاغذی، تأکید آجری `#9e4a2b`، تم روشن/سپیا/تاریک)؛ فونت‌ها Vazirmatn، Literata، JetBrains Mono — همه بسته‌بندی‌شده، بدون CDN |
| زبان‌ها | رجیستری `packages/text/src/languages.ts` فقط `en` و `fa` دارد |
| داده‌ها | `data/` در ریشهٔ مخزن (git-ignored): `app.db`، `uploads/`، `audio/`، `book-pdf/` … |
| قواعد ثابت پروژه | `CLAUDE.md`: RTL منطقی، هیچ رشتهٔ فارسی در کامپوننت (همه در `i18n/fa.json`، با آزمون نگهبان)، `fa`/`en` در کد ثابت نشود، پرامپت‌ها فقط در `prompts/`، هر خروجی LLM با zod، متن کتاب داده است نه دستور، بدون متن دارای حق نشر در مخزن |

---

## ۲. معماری پیشنهادی

```
 مرورگر (همان برنامه، dir=rtl)
 ┌────────────────────────────────────────────────────────────────────────┐
 │  /  کتابخانهٔ ترجمه        │  /lessons  «درسنامه آموزشی»  (سرفصل جدا)     │
 │  (بدون تغییر)             │  features/lessons/                           │
 │                           │   ├ LessonsLibrary · AddLessonBook · BookMap │
 │                           │   ├ BookHome · LessonPage (split view)       │
 │                           │   └ renderer/  ← کامپوننت‌های BRAND §۶        │
 └──────────────┬─────────────────────────────┬───────────────────────────┘
                │ /api/v1/...                  │ /api/v1/lessons/...
 ┌──────────────▼─────────────────────────────▼───────────────────────────┐
 │  apps/api (Fastify)                                                     │
 │   routes/* (موجود)           lessons/  (جدید)                            │
 │                               ├ routes.ts      کتاب، نقشه، درس، پیشرفت     │
 │                               ├ ingest.ts      PDF ← WebP + متن (worker)   │
 │                               ├ pipeline.ts    ۷ مرحلهٔ PRD §۷.۱ (صف jobs)  │
 │                               ├ ai.ts = LessonAiClient ─┐                  │
 │                               ├ tts/ edge.ts · sapi.ts  │                  │
 │                               └ export/ web.ts · pdf.ts │                  │
 └──────────┬──────────────────────────────────┬──────────┼──────────────────┘
            │                                  │          │
 ┌──────────▼─────────┐  ┌─────────────────────▼───┐  ┌───▼──────────────────────┐
 │ packages/pdf       │  │ packages/lessons (جدید) │  │ packages/ai (موجود)       │
 │ رندر صفحه، OCR      │  │ اسکیمای zod درس/نقشه/   │  │ همان موتورها و specها      │
 │ (موجود؛ +fra/deu)  │  │ واژه‌نامه، توکن‌ساز،     │  │ + taskهای lesson_*        │
 └────────────────────┘  │ تصحیح، diff، نرمال‌سازی │  │ + ورودی تصویر (اختیاری)   │
                         └─────────────────────────┘  └──────────┬───────────────┘
                                                                 │
                                   Claude Code / Gemini / OpenRouter / Ollama
 ذخیره‌سازی:
   data/lessons-library/<book-slug>/   ← فایل‌ها منبع حقیقت‌اند (PRD §۸.۱)
   data/app.db                         ← jobs (صف موجود) + lesson_progress (جدول جدید)
```

### ۲.۱ نمایشگر درس = UI وب (پیشنهاد سوپرپرامپت تأیید می‌شود)
برنامه خودش وب است، پس WebView لازم نیست. **یک مجموعه کامپوننت React** (`features/lessons/renderer/`) سه جا به کار می‌رود:
1. **داخل برنامه** — صفحهٔ درس با نمای دوتکه.
2. **وب‌سایت استاتیک** — یک ورودی جدای Vite (`apps/web/lessons-site.html`) که همان renderer را با دادهٔ JSON کنار خودش می‌سازد؛ بدون سرور، پیشرفت در localStorage، صداهای کش‌شده کنار فایل‌ها.
3. **PDF** — مسیر چاپی `/lessons/:book/print/:lessonId` با CSS چاپ (BRAND §۱۲) که Edge (همان راه ADR-046) به PDF تبدیل می‌کند.

### ۲.۲ ساختار پوشه‌های کد جدید
```
packages/lessons/src/        اسکیما (zod + خروجی JSON Schema)، توکن‌ساز واژه، نرمال‌ساز، تصحیح تمرین، diff دیکته
apps/api/src/lessons/        مسیرها، ورود کتاب، خط سازنده، LessonAiClient، TTS (edge/sapi)، خروجی‌ها
apps/web/src/features/lessons/  صفحه‌ها + renderer/ + styles/lessons.css (توکن‌های برند، محدود به این بخش)
prompts/lessons/             extract_raw.md، book_map.md، lesson_builder.md، exercise_feedback.md، word_lookup.md
prompts/lessons/translit/    fr.md، en.md، de.md
fixtures/lessons/            کتاب نمونهٔ ساختگی فرانسوی (متن اصیل خودمان — نه Taxi)
```

---

## ۳. کتابخانه‌ها

| نیاز | پیشنهاد | وضعیت | حجم تقریبی | مجوز |
|---|---|---|---|---|
| PDF ← تصویر | pdfjs-dist + @napi-rs/canvas (WebP با `canvas.encode('webp')`) | **موجود** | ۰ | Apache-2.0 / MIT |
| خواندن تصاویر JPG/PNG/WebP ورودی | همان @napi-rs/canvas | موجود | ۰ | MIT |
| OCR | tesseract.js 7 | موجود | ۰ | Apache-2.0 |
| دادهٔ OCR فرانسوی/آلمانی | `@tesseract.js-data/fra`، `@tesseract.js-data/deu` | **جدید** | چند MB هر کدام | Apache-2.0 |
| اعتبارسنجی اسکیما | zod 4 (+ `z.toJSONSchema` برای مستند) | موجود | ۰ | MIT |
| SQLite | better-sqlite3 + Drizzle (`app.db` موجود) | موجود | ۰ | MIT / Apache-2.0 |
| Edge TTS | `msedge-tts` (کلاینت Node برای سرویس «Read Aloud» مایکروسافت) — یا پیاده‌سازی مستقیم با WebSocket | **جدید** | کوچک (< ۱ MB) | MIT (پیش از نصب بازبینی می‌شود) |
| صدای ویندوز | PowerShell + `System.Speech` / WinRT `Windows.Media.SpeechSynthesis` | بدون وابستگی | ۰ | بخشی از ویندوز |
| ساخت PDF | Edge نصب‌شده + playwright-core | موجود | ۰ | Apache-2.0 |
| Markdown فارسی | react-markdown + rehype-sanitize | موجود | ۰ | MIT |
| فونت سریف زبان مقصد | Literata (موجود) — جایگزین مجاز BRAND §۳ | موجود | ۰ | OFL |
| فونت IPA | `@fontsource/noto-sans-mono` (نشانه‌های IPA دارد) | **جدید** | ~۰٫۵ MB | OFL |
| نمایش جزوهٔ PDF (T3) | نمایشگر PDF خود مرورگر در iframe | بدون وابستگی | ۰ | — |
| شکل موج و Whisper (F6، P2) | بعداً تصمیم | — | — | — |

هیچ وابستگی سنگین (> ۲۰ MB) یا نصب سیستمی در فازهای ۱ تا ۸ لازم نیست. تنها «نصب سیستمی» پیشنهادی **صدای فرانسوی ویندوز** است (بخش ۶) که کار خود مالک در تنظیمات ویندوز است.

---

## ۴. فایل‌های موجود که تغییر می‌کنند

همه افزایشی‌اند؛ هیچ رفتار فعلی ترجمه عوض نمی‌شود.

| فایل | تغییر | فاز |
|---|---|---|
| `apps/web/src/app/App.tsx` | مسیرهای `/lessons/...` (lazy) | ۱ |
| `apps/web/src/features/library/LibraryPage.tsx` | دو تب در سربرگ: «ترجمه» · «درسنامه آموزشی» (یک کامپوننت `AppTabs` مشترک) | ۱ |
| `apps/web/src/i18n/fa.json` | کلیدهای `lessons.*` | همه |
| `apps/api/src/app.ts` | ثبت `lessons/routes.ts` | ۱ |
| `apps/api/src/db/schema.ts` + `drizzle/0006_lessons.sql` | جدول `lesson_progress`؛ مقدار تازهٔ `stage` در jobs (`lesson`) | ۳ و ۵ |
| `apps/api/src/jobs/runner.ts` | اجراکنندهٔ jobهای `lesson` (همان صف و lease) | ۳ |
| `packages/shared/src/agent.ts` | افزودن کارهای `lesson_extract`، `lesson_map`، `lesson_build`، `lesson_feedback`، `word_lookup` به `AGENT_TASKS` | ۲–۵ |
| `packages/ai/src/engine/specs.ts` | spec هر کار جدید (اسکیما از `packages/lessons`) | ۲–۵ |
| `packages/ai/src/engine/providers.ts`، `claude-cli.ts`، `provider-engine.ts` | ورودی تصویر (اختیاری، پس از تأیید) | ۲ |
| ~~`packages/text/src/languages.ts`~~ | **تغییر نمی‌کند** (فاز ۱): زبان‌های درسنامه فهرست جدای خود را در `packages/lessons` دارند، چون این رجیستری منوهای بخش ترجمه را می‌سازد | — |
| `packages/pdf/src/extract.ts`، `index.ts` | export کردن `extractPage` و ساخت تصویر صفحه (فایل‌های تازهٔ `page-images*.ts`) | ۱ |
| `apps/web/src/lib/api.ts` | export کردن `request` برای استفادهٔ API درسنامه | ۱ |
| `packages/pdf/package.json` | دادهٔ OCR فرانسوی/آلمانی (پس از تأیید) | بعد |
| `apps/web/vite.config.ts` | ورودی دوم برای وب‌سایت استاتیک | ۸ |

هر تغییر در `packages/*` همراه آزمون است (قاعدهٔ ۱۲ پروژه).

---

## ۵. موتور AI — `LessonAiClient`

- لایه‌ای نازک در `apps/api/src/lessons/ai.ts` روی **همان** registry موتورها (`packages/ai`): کار‌ها spec، پرامپت در `prompts/lessons/`، اعتبارسنجی zod و دور اصلاح دارند؛ PRD می‌گوید «تا ۲ بار اصلاح» — برای کارهای درس ۲ دور تنظیم می‌شود.
- انتخاب موتور: دو تنظیم تازه «موتور ساخت درس» و «موتور بازخورد تمرین» (PRD C1). پیش‌فرض پیشنهادی: **Claude Code (sonnet)** برای ساخت درس (کیفیت IPA و توضیح)، و موتور «دستیار» فعلی برای بازخورد و پاپ‌آپ واژه.
- کش: هش (کار + ورودی + پرامپت + مدل) ← `work/<lessonId>/cache/`؛ تکرار همان درخواست هزینه ندارد.
- ساخت بخش‌به‌بخش: `lesson_build` با `section` (intro, dialogue, grammar, vocab, …) جدا فراخوانده و سپس سرهم و یک‌جا اعتبارسنجی می‌شود.
- **تصویر:**
  - Claude Code: `claude -p --input-format stream-json` پیام کاربر را به‌صورت content block (متن + تصویر base64) می‌پذیرد — در فاز ۲ با یک آزمون واقعی روی یک صفحه تأیید می‌شود.
  - Gemini (OpenAI-compatible): `image_url` با data URL.
  - Ollama qwen3:14b و مدل‌های OpenRouter رایگان: بدون تصویر ← مسیر متن.
- **مسیر متن (پیش‌فرض و جایگزین):** اگر PDF لایهٔ متنی دارد، متن با مختصات (همان `packages/pdf`) به‌همراه چیدمان ستونی به موتور می‌رود؛ اگر ندارد OCR با `fra`/`deu`. اگر موتور تصویر نخواند، هشدار PRD §۷.۱ نمایش داده می‌شود.

---

## ۶. صدا — `TtsProvider` درسنامه

مستقل از کتاب صوتی فارسی (ADR-041)؛ آن بخش دست نمی‌خورد.

| | Edge TTS (آنلاین) | صدای ویندوز (آفلاین) |
|---|---|---|
| پیاده‌سازی | `EdgeTtsProvider`: MP3 از سرویس Read Aloud مایکروسافت، صداهای Neural مثل `fr-FR-DeniseNeural` | `WindowsSapiProvider`: PowerShell پنهان، WAV ← (MP3 اگر ffmpeg هست) |
| سرعت «آهسته» | `rate=-30%` در SSML | `Rate` یا prosody در SSML |
| کش | `data/lessons-library/<slug>/audio/<hash(متن+صدا+سرعت)>.mp3` | همان |
| نکته | سرویس رسمی و مستند نیست و ممکن است روزی تغییر کند ← بازگشت خودکار به ویندوز | روی این PC **فقط صدای انگلیسی** نصب است. فرانسوی: Settings ← Time & language ← Speech ← Add voices ← French. صداهای «OneCore» با WinRT خوانده می‌شوند |

«فقط یک صدا در لحظه» و هایلایت جمله در مرورگر (یک `AudioController` مشترک). صدای اصلی CD با `<audio>` و `start/end` از فایل منبع پخش می‌شود و کپی نمی‌شود.

---

## ۷. ذخیره‌سازی

```
data/lessons-library/<book-slug>/
  book.json  pages/  work/<lessonId>/  lessons/<lessonId>.json  glossary.json
  conjugations/  audio/  exports/web/  exports/pdf/
  source.json   ← فقط مسیر فایل‌های اصلی کاربر (فقط خواندنی؛ هیچ کپی و جابه‌جایی — قاعدهٔ ۸)
```
- **انحراف از PRD §۸.۱:** به‌جای `progress.sqlite` در هر کتاب، پیشرفت در جدول `lesson_progress` داخل `data/app.db` (یک پایگاه، یک سیستم مهاجرت، پشتیبان‌گیری ساده). خروجی وب از localStorage استفاده می‌کند.
- **انحراف از PRD §۸.۲:** کلیدهای `fa`/`en`/`faPron` به‌صورت عام نام‌گذاری می‌شوند (`tr` = ترجمه به زبان توضیح، `tr2` = ترجمهٔ دوم، `pron` = آوانویسی به خط زبان توضیح) چون قاعدهٔ ۲ پروژه زبان ثابت در کد را منع می‌کند و PRD خودش «زبان توضیح» و «زبان دوم» را قابل تغییر می‌خواهد. ظاهر و معنی همان است.

---

## ۸. ظاهر — نگاشت توکن‌ها

قاعدهٔ اول BRAND_GUIDE: پوستهٔ فعلی حاکم است. پیشنهاد:
- پوسته (سربرگ، تب‌ها، فونت Vazirmatn، تم روشن/سپیا/تاریک) همان «دوزبانه».
- **داخل بخش درسنامه** توکن‌های BRAND §۲ با پیشوند `--sl-*` روی `[data-module="lessons"]` تعریف می‌شوند (آبی `#1F4E9C`، قرمز `#D7263D`، جعبه‌های نکته/هشدار/موفقیت) و جفت تاریک آن‌ها به `data-theme="dark"` گره می‌خورد. سپیا ← همان روشن.
- نگاشت: `--color-bg` ← `--bg`، `--color-surface` ← `--surface`، `--color-border` ← `--border`، `--color-text(-muted)` ← `--text(-muted)` (از پوسته)؛ `--color-primary`، `--color-accent`، `--color-ipa` و رنگ‌های معنایی ← جدید.
- فونت زبان مقصد: Literata (موجود؛ جایگزین مجاز). IPA: Noto Sans Mono (جدید، OFL).
- RTL: کامپوننت موجود `components/Bdi.tsx` گسترش می‌یابد به `<TargetText lang>` که همیشه `<bdi dir="ltr" lang>` می‌سازد؛ آزمون نگهبان علامت‌های نگارشی (PRD §۱۰ بند ۷) خودکار می‌شود.

---

## ۹. آزمون‌ها و تضمین «نشکستن ترجمه»

- پس از هر فاز: `pnpm lint && pnpm typecheck && pnpm test && PW_WEB_PORT=4273 pnpm e2e`.
- آزمون واحد برای: اسکیما، توکن‌ساز (`l'île` ← `île`)، نرمال‌سازی دیکته (`'` و `’`)، تصحیح هر نوع تمرین، کش، نقشهٔ کتاب.
- e2e برای: ورود کتاب نمونه، نقشه، ساخت درس با موتور `mock`، پاپ‌آپ واژه، تمرین و ماندگاری پاسخ.
- **هیچ صفحه یا متنی از Taxi 1 وارد مخزن نمی‌شود** (قاعدهٔ ۱۰). یک کتاب نمونهٔ کوتاه ساختگی فرانسوی با متن خودمان در `fixtures/lessons/`. آزمون واقعی Taxi 1 فقط روی `data/` مالک.

---

## ۱۰. تناقض‌ها با اسناد (گزارش طبق سوپرپرامپت)

| # | تناقض | راه پیشنهادی |
|---|---|---|
| ۱ | `docs/PRD.md` از قبل PRD خود برنامه است | سه سند در `docs/study-lessons/` کپی شدند؛ اصل‌ها در `education corss/` دست‌نخورده‌اند |
| ۲ | سوپرپرامپت: پرامپت‌ها در `study-lessons/prompts/` — CLAUDE.md: فقط در `prompts/` | `prompts/lessons/` |
| ۳ | اسکیما کلید `fa`/`en` دارد — قاعدهٔ ۲ پروژه | کلیدهای عام (بخش ۷) |
| ۴ | `progress.sqlite` جدا | جدول در `app.db` (بخش ۷) |
| ۵ | «نرم‌افزار دسکتاپ / WebView» | برنامه وب محلی است؛ WebView لازم نیست |
| ۶ | «SAPI آفلاین» برای فرانسه | صدای فرانسوی ویندوز نصب نیست؛ نصب با مالک |
| ۷ | «همان موتور ترجمه» | ترجمه با Claude Code و دستیار با Ollama است؛ پیشنهاد: ساخت درس با Claude Code |
| ۸ | اسکرین‌شات‌های نمونهٔ مرجع | در پوشه‌ها پیدا نشد؛ جای آن‌ها `docs/study-lessons/reference/` (git-ignored پیشنهاد می‌شود چون از سایت دیگری‌اند) |
| ۹ | معیار «درس ۱۱ در کمتر از ۱۰ دقیقه» | با Claude Code و ساخت بخش‌به‌بخش (~۸–۱۰ فراخوانی) شدنی است ولی مرز است؛ پیش‌ساخت صدا موازی و جدا از این زمان |

---

## ۱۱. ریسک‌ها

| ریسک | کاهش |
|---|---|
| ورودی تصویر Claude Code در حالت headless رفتار پیش‌بینی‌نشده داشته باشد | آزمون واقعی در آغاز فاز ۲؛ مسیر متن/OCR همیشه هست |
| Edge TTS (غیررسمی) قطع شود | بازگشت خودکار به صدای ویندوز + اعلان؛ Azure (موجود، کلیددار) گزینهٔ سوم |
| IPA و آوانویسی فارسی ناهمسان | جدول ثابت `translit/fr.md` (برای تأیید مالک) + غنی‌سازی مرحلهٔ ۵ + ویرایش دستی |
| PDF اسکن‌شدهٔ Taxi با کیفیت پایین | OCR فرانسوی + تصویر صفحه برای موتورهای تصویرخوان |
| حجم کار (۸ فاز) | هر فاز جدا، با commit و توقف |
| سرور در حال اجرا کد قدیمی را دارد | پس از هر فاز: پنجرهٔ سیاه «دوزبانه» بسته و دوباره باز شود |

---

## ۱۲. پرسش‌های باز (برای مالک)

1. پایهٔ شاخه: `feature/study-lessons` از `feat/cover-studio` ساخته شد (همهٔ کارهای اخیر را دارد). مورد قبول است؟
2. رنگ‌ها: آبی/قرمز برند **فقط داخل** بخش درسنامه (پیشنهاد)، یا همان رنگ آجری «دوزبانه»؟
3. موتور ساخت درس: Claude Code (sonnet) پیش‌فرض باشد؟
4. نصب: دادهٔ OCR فرانسوی و آلمانی (چند MB)، فونت Noto Sans Mono، و `msedge-tts` — مجاز است؟
5. صدای فرانسوی ویندوز را خودتان نصب می‌کنید (برای حالت آفلاین)؟
6. کتاب Taxi 1: PDF متنی است یا اسکن‌شده؟ کتاب کار و فایل‌های CD کجای دیسک‌اند؟ (فقط خوانده می‌شوند)
7. اسکرین‌شات‌های سایت نمونه را در `docs/study-lessons/reference/` می‌گذارید؟
