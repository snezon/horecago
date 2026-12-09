# Horeca.tech — Память проекта и журнал внедрённых изменений

Актуально на: **09.12.2026** (ветка `feat/vms-pilot`, завершены **Этапы 1–4** архитектурной стабилизации и **Волны 1–8** аудита безопасности, финансов, UX и рантайма, `86/86` файлов / `547/547` тестов зелёные).

---

## 1. Инфраструктура и деплой
- **Прод-домен:** `https://horecago.tech`
- **Сервер:** Timeweb VPS `root@5.42.117.211`
- **Директория кода на сервере:** `/root/horecago`
- **База данных (SQLite):** `/root/horecago-data/db/prod.db`
- **Systemd-сервис:** `horecago` (слушает `127.0.0.1:3100`)
- **OCR (152-ФЗ, РФ):** Yandex Cloud Vision OCR + YandexGPT Lite (`YANDEX_FOLDER_ID`, `YANDEX_API_KEY` настроены в `/root/horecago/.env` на проде).
- **QA-чеклист:** `/Users/snezone/Horeca_tech_QA_Checklist.xlsx` (и копия на рабочем столе).

---

## 2. Реализованные модули и продуктовые решения

### 2.1 Авторизация, онбординг и переключение организаций
- **Инвайт-ссылка `/join/[token]`** (`ca752b8`, `30debf5`): встроенный 2-табовый вход прямо на странице инвайта (по умолчанию «Создать пароль и войти»), сохранение `next` и `orgId` при входе по magic-link и паролю.
- **Переключатель организаций `WorkspaceSwitcher`** (`d9e2f35`, `c587ada`):
  - Создание новой организации прямо из шапки (`/api/workspace/create`).
  - Скрыт пункт «Личный кабинет · Исполнитель» для не-исполнителей; убран «Присоединиться по коду организации».
  - Названия ролей: `OWNER` → «Владелец», `ADMIN` → «Администратор».
- **Главная страница `/`** (`dfdfac8`, `a4c073b`): авторизованные пользователи сразу перенаправляются в свой кабинет (`/hr`, `/agency/shifts`, `/feed`); для гостей — лендинг с одной кнопкой «Войти».
- **Телефоны и селекты** (`d7310e9`, `f5a956e`):
  - Переиспользуемый `PhoneInput.tsx` с автоматической маской `+7 (926) 000-00-00` (телефон необязателен в онбординге HR/агентства и профиле HR).
  - Глобально исправлены стрелки `<select>` и переполнение `<input type="date"|"time">` в Safari/iOS (`app/globals.css`).

### 2.2 Кабинет отеля (HR / Владелец / Супервайзер)
- **Настройки отеля (`/hr/settings`)** (`d7310e9`, `8dc9f96`):
  - 3 плоские вкладки: **Реквизиты · Команда · Справочники**.
  - Клиентская и серверная валидация реквизитов с красной подсветкой (`RequisitesForm.tsx`); убраны выбор тарифа (перенесён в `/profile`) и ручная секция аккредитации агентств.
  - Во вкладке **Справочники** управляются **Должности** (с защитой от дублей и синонимов через `lib/domain/position-match.ts`), **Подразделения (ЦФО)** и **Грейды**. Базовый каталог должностей HoReCa расширен до 26 позиций (`prisma/seed.ts`).
- **Смены (`/hr`, `/hr/shifts/new`, `/hr/shifts/[id]`)** (`b3f1e4a`, `73ea491`, `13fc51e`):
  - Живой авторасчёт «Итого за смену, ₽» от `₽/час × часы` (`ShiftScheduleAndPay.tsx`, `ShiftWhenFields.tsx`).
  - Подсказки дублей должностей и ссылка «Создать должность: Настройки → Справочники».
  - Надёжное редактирование смены (`force-dynamic`, `step={1}`, полная ревалидация, баннер сохранения `?saved=1`).
  - На дашборде `/hr` входящие отклики (`Разобрать (N)`) отделены от исходящих приглашений HR (`Ждём ответ (N)`).
- **Навигация, Аналитика, Профиль** (`dfdfac8`):
  - Переименовано: «СБ» → **«Допуски»**, «Табель» → **«Сверка»**.
  - Разблокирована `/hr/analytics` (убран paywall, чистые пустые состояния).
  - В `/profile` добавлено редактирование **Почты (логина)** для всех ролей и перенесён блок **Тариф**.

### 2.3 Проверка СБ отеля (`/hr/security`) — ручной и автоматический путь (`e0f1817`)
- **БД:** в `WorkerOrgClearance` добавлено поле `sbReason String?` (применено на проде через `prisma db push`).
- **Права:** пресетам `HR` и `SUPERVISOR` в `lib/domain/permissions.ts` добавлено право `SECURITY` (чтобы отмечать ответы внешней СБ вручную). Для автоматического режима остаётся отдельная роль **«Служба безопасности (СБ)»** (с правом `SECURITY`), которая при входе сразу попадает в `/hr/security`.
- **Выгрузка файла для СБ:** `GET /api/hr/export-sb?tab=...` выгружает UTF-8 BOM CSV для Excel со всеми полями кандидатов (ФИО, дата рождения, паспорт, ИНН, ЛМК и срок, телефон, должности, агентство, смена, статус СБ, причина).
- **Три решения СБ (`SecurityDecisionControls.tsx`, `app/hr/security/actions.ts`):**
  1. **Допустить СБ** (`APPROVED`).
  2. **Отклонить (доработка)** (`REVISION`) + обязательная причина → агентству уходит уведомление (`SECURITY_REVISION`) с причиной; после исправления **повторная подача разрешена** и автоматически возвращает статус в `PENDING`.
  3. **Не допущен (блок)** (`REJECTED`) + причина → финальный блок на объект (`checkWorkerEligibility` блокирует подачу от любых агентств и самоотклик); уведомление уходит только агентству (не кандидату).

### 2.4 Кабинет HR-агентства (`/agency/shifts`, `/agency/workers`)
- **Смены агентства (`/agency/shifts`)** (`b37c9a2`): открытые смены видны все, а завершённые/закрытые — только те, в которых участвовало данное агентство.
- **Сканер документов 152-ФЗ** (`e43b153`): Yandex Vision OCR (`passport` + `handwritten`) + YandexGPT Lite (`lib/domain/yandex-ocr.ts`). Проверено на реальном паспорте — работает точно.
- **Сотрудники агентства (`/agency/workers`)** (`008ec09` → `330d324`):
  - **Вкладки:** `База агентства`, `Приглашения и запросы`, `Топ-рейтинг` (убраны старая вкладка «Зарегистрировались сами» с чужими пользователями и вкладка «Допущены»).
  - **Последовательная форма добавления/редактирования:**
    1. Скан паспорта / медкнижки (с зелёной подсветкой распознанных полей);
    2. Паспорт (единое поле `4512 123456`) + Дата рождения + Медкнижка (ЛМК);
    3. ИНН и проверка статуса самозанятого НПД (ФНС) / Jump.Finance (единое поле ИНН, без дублей);
    4. Контакты и проживание: Телефон `*`, Email (необязательно — для отправки письма и согласия 152-ФЗ), Город, Адрес с автоподсказкой;
    5. Должности (мультивыбор чипами).
  - **Статус СБ по отелям:** отображается в таблице и прямо внутри открытой карточки сотрудника (включая причину доработки или недопуска).
  - **Открытие и удаление:** клик по любой части строки активного сотрудника открывает карточку на редактирование; удаление доступно и в таблице/мобильной карточке (с подтверждением), и кнопкой **«Удалить сотрудника из базы»** внутри карточки, и для ожидающих запросов / email-приглашений (`deleteAgencyInvite`).
  - **152-ФЗ и повторное напоминание:** для уже зарегистрированных на платформе исполнителей статус **«Ждёт согласия сотрудника»**, кликабельная карточка с пояснением, кнопка **«Напомнить»** (`remindPendingWorker`).
  - **Личный кабинет сотрудника (`/profile`)** (`23c5f29`): блок **«Запрос от HR-агентства · Согласие на обработку ПДн (152-ФЗ)»** вынесен в самый верх страницы с кнопкой **«Дать согласие и принять»** (`recordConsent` + активация представления).

---

## 3. Архитектурная стабилизация (07.12.2026)
- **Этап 1 (`2ef4dff`):** исправлены все 7 системных багов сохранения форм (`RequisitesForm`, `CheckinRow` `step="any"`, `ShiftScheduleAndPay`, модалки `AgencyShiftsBoard`/`AgencyWorkersBoard`, очистка полей профиля, понижение `ADMIN`), закрыты P0-уязвимости (email-верификация админа, запрет самоапгрейда `PREMIUM`, эскалация `MANAGER → ADMIN`, атомарный `consumeMagicLink`, fail-closed вебхуки/SMTP, защита `PAID` в импорте Bruno, `lib/csv.ts`, `lib/safe-redirect.ts`) и P0 по 152-ФЗ (маскировка ПДн в `geo-matching.ts`, запрет авто-восстановления `REVOKED`, защита `ShiftFile`/`worker-lookup`, бэкап `uploads/` + `PRAGMA integrity_check`).
- **Этап 2 (`c7d1b1a`):** установлен `zod`, созданы `lib/validation/primitives.ts`, `lib/guards.ts`, `lib/domain/clearances.ts`; обёрнуты в `prisma.$transaction` найм/снятие (`hiring.ts`), инвайты (`workspace.ts`), отзыв представительства (`representation.ts`), слияние должностей с сохранением `PositionGrade` (`positions.ts`), чекин (`checkin/actions.ts`), попарная слепота отзывов (`reviews.ts`); CRUD сотрудников вынесен из `app/agency/shifts/actions.ts` в `app/agency/workers/actions.ts`; все 11 API-роутов JSON/FormData защищены от 500 при битом теле; починены все устаревшие тесты + добавлен `tests/phase1-phase2-security-domain.test.ts` (**491/491 зелёные**).
- **Этап 3 (`11b3088`):** созданы единые UI-примитивы `components/ui/{Modal,Banner,StatusBadge,ConfirmForm,UnderlineTabs}.tsx` и общие утилиты в `lib/format.ts` и `lib/datetime.ts`; унифицирована палитра `ink-*` и `accent-*` (индиго `#4F46E5`) в `tailwind.config.ts`; добавлен `force-dynamic` на все 12 динамических страниц; разбит монолит `AgencyWorkersBoard.tsx` (1 544 → 415 строк + 5 чистых модулей); вынесен `CreateAgencyShiftModal` и убраны дубли календаря из `AgencyShiftsBoard` и `hr/ShiftsBoard`; тяжёлые серверные запросы вынесены в `lib/services/{hr-security,agency-workers}.ts` (единый сервис для `/hr/security` и `/api/hr/export-sb`), ограничена выборка в `/hr/analytics`.
- **Этап 4 (`3fdb38f`):** добавлены 13 индексов горячих запросов БД, таблица `PiiAuditLog` (152-ФЗ аудит `VIEW_DOCUMENT` / `EXPORT_SB` через `lib/audit.ts`), поле `Notification.dedupeKey` и `PRAGMA synchronous=NORMAL` + `foreign_keys=ON` в `lib/db.ts`; созданы `/api/health`, `app/error.tsx` и `app/global-error.tsx`; защищены все 6 кронов от наложения через `lib/cron-runner.ts`, добавлена ежедневная очистка просроченных `Session`/`MagicLink`, починена дедупликация уведомлений по нескольким отелям (`dedupeKey`) и убраны повторные пересчёты табеля в `monthly-report.ts`; добавлены таймауты и логирование для Telegram, IMAP (лимит батча 50), DaData, YandexGPT, Jump.Finance (МСК-дата для ФНС, без утечки сырого upstream-ответа), Web Push (кэш VAPID + timeout); удалён зарубежный Nominatim (строгий российский контур 152-ФЗ); добавлен заголовок HSTS и синхронизирован `.env.example`; добавлены тесты `tests/phase4-ops-audit.test.ts` (**79/79 файлов, 496/496 тестов зелёные**).

## 4. Комплексный аудит безопасности и логики (09.12.2026) — закрыты все 3 волны
- **Очистка демо-данных на проде:** удалены все 44 демо-аккаунта (`@demo.horecago.test`, `@horecago.demo`), 11 демо-организаций, 300 демо-смен и `demo-passport.pdf`; выключен `ENABLE_DEMO=0` (`/demo` и `/api/demo/login` → `404`).
- **Волна 1 (`20b7827` — Безопасность, Auth, RBAC, 152-ФЗ):** узкие DTO в `ShiftPerksFields`/`ShiftRequirementsFields` (закрыта утечка `passwordHash`/паспортов/отзывов в RSC), `lib/csrf.ts` (`Origin`/`Sec-Fetch-Site`/`application/json`) на MiniApp и workspace API, запрет автопривязки по cookie в `/api/auth/miniapp`, убран поддельный `emailVerifiedAt: new Date()` в `join-invite`/`addTeamMember`/`addAgencyWorker`, `verified: false` для самосозданных отелей, `requirePlatformAdmin()` на `/admin/orgs`, защита `OWNER`/`ADMIN`/самоэскалации в `hr/settings`, отзыв сессий при смене пароля/email и первой верификации, `safeRelativePath` + `try/catch/finally` в `/login` и `/register`, полный CSP в `next.config.mjs`, единая E.164 нормализация телефонов (`normalizePhone`), защита `worker-lookup` от подмены Jump.Finance, `recordPiiAccess` в `worker-lookup` и `export-1c`, запрет перехвата `@agency.horecago.local` и тихой активации `AgencyInvite`, серверный `canAccessDepartment` для `SUPERVISOR`, `Cache-Control: private, no-store` на сканах и экспортах.
- **Волна 2 (`15ad4c9` — Смены, СБ, чекин, мессенджеры, финансы):** инварианты СБ (`REJECTED`/`BLACKLIST`) и пересечений внутри `hireApplication`, автоматическое снятие будущих смен при блоке СБ/ЧС, CAS-цикл в `releaseHire` + статус `CANCELLED`, автонайм без `initiator: "HR"` и завышенных агентских ставок, слепые отзывы + защита `PAID` в чекине/Bruno/обновлении смены, hex-подпись в `signMessengerLinkToken` (0% сломанных ссылок TG/MAX) + атомарный `linkMessengerByToken`, фикс `workerFilterWhere` для граждан РФ, разделение актуальных/архивных смен на `/hr` и `/agency/shifts`, сверка УПД по НДС/`totalWithVat`/ИНН + линейный XML-парсер и защита от ZIP-бомб в Bruno, фикс `\r` в `lib/csv.ts`.
- **Волна 3 (`8c48c87` — Модалки, rate-limit, magic bytes, кроны и Ops):** `lib/file-magic.ts` + квоты и rate-limit на загрузки и DaData/OCR/magic-link, IPv6 `[::1]` SSRF-фикс + лимит push-подписок, `x-real-ip`/правый хоп в `clientIpOf`, отображение ошибок внутри `WorkerEditorModal` без сброса ввода, `ConfirmForm` на опасных действиях `/agency/settings`, МСК-границы и изоляция супервайзера в `monthly-report.ts`, `max(expiresAt)` в `MEDBOOK_EXPIRING`, усиленный `scripts/backup-db.sh`.
- **Финальный хвост аудита (`bb561aa`):** `User.pendingEmail`, защита `GET/HEAD /auth/verify` от почтовых сканеров (POST-подтверждение), выбор периода в `/agency/finance` вместо `take: 300`, баннеры `?verify=` и `tariff_request` в `/profile`, синхронизация `CheckinRow`, очистка `ShiftFile` при отмене черновика, нейтральные ответы и per-email rate-limit в `join-invite`, `connection_limit=1` для SQLite.
- **Волна 4A/4B/4C (`46f004d` — закрытие второго независимого аудита + re-audit диффа):** `MagicLink.purpose` (`LOGIN` | `EMAIL_CHANGE` | `REGISTER_VERIFY`) + `targetUserId`, `canAccessSensitiveWorkerPii` по 6 векторам 152-ФЗ, `orgId: null` в `geo-matching`, одноразовые 15-мин `MessengerLinkToken`, allowlist WebPush, синхронизация `markOutcome` ↔ чекин ↔ `JUMP_DIRECT`, `WorkerProfile` upsert при согласии 152-ФЗ, `ConfirmForm` без `window.confirm()`, `<СвИП>` генерация и парсинг в УПД 5.03.
- **Волна 5 (09.12.2026 — закрытие всех 6 CRITICAL, 15 HIGH, 17 MEDIUM и 12 LOW повторного аудита `46f004d`):**
  - Безопасность: полная зачистка `telegramId`/`maxUserId`/`pushSubscription`/`messengerLinkToken` при первом входе по независимому `LOGIN`-линку + запрет привязки мессенджеров до подтверждения реальной почты (C-1); fail-closed `verifySameOriginRequest` + `POST /auth/verify` + `/api/consultation` + CORP на `/uploads/[file]` (H-2); `canAccessSensitiveWorkerPii` в `worker-lookup` (H-1), `hr/timesheet` (H-8) и `setWorkerListStatus` (M-15); защита `OWNER`/`ADMIN` от понижения через старый `OrgJoinRequest` (H-3); rate-limit + XLSX magic bytes на `import-bruno`, rate-limit на `reconcile-upd`/`addTeamMember`, жёсткий лимит OCR для неподтверждённых аккаунтов (M-1).
  - Тупики и UX: фикс `.local`-баннера для MiniApp и `/api/auth/resend` (C-2); ошибки внутри модалок агентства (C-3); переподача `REJECTED`-кандидата (C-4); `markHotelPayoutPaid` строго по периоду МСК без перезаписи прошлых месяцев и `PROCESSING` (C-5); корректная обработка синтетических `@agency.horecago.local` при приглашении (C-6); бейдж `CANCELLED` и отменённые будущие смены (H-4); кнопка «Отвязать» TG/MAX + очистка `MessengerLinkToken` кроном (H-5); `MiniAppBridge` не перехватывает `/login`/`/register`/`/join/*`, восстановлен `join_<token>` из бота (H-6); ссылка `/profile` для `AGENCY` + `returnTo` пароля (H-7); мульти-отельный `/profile` и `openNotification` (H-9, H-10); фильтр начавшихся смен на `/worker/[id]` и в приглашениях (H-11, M-9); `BrunoImporter` с `applicableCount` и `.catch()` (H-12); `ConfirmForm` и права в `/hr/settings` и `/hr/shifts/[id]` (H-13); `max-h-[90dvh]` и вход по коду в `WorkspaceSwitcher` (H-14); явные МСК `+03:00` границы в табеле/1С/УПД/финансах, `ADMIN`-уведомления и ИП без `/000000000` в УПД (H-15); исправлены все M-2…M-15 и LOW (Backspace телефона, `LocationFields`/`MetroPicker`, `AddressAutocomplete`, `DUPLICATE` отзыва, `/join/[token]`, `EmployerPage`, `WorkerFilters`, `emailStatus=rate`, 7-дневный cooldown, `PROCESSING` в `releaseHire`, `BLACKLIST` в чекине, `withdrawApplication`, `PushToggle`, `/login`, `/feed`, `AgencyWorkersBoard`).
- **Волна 6 (09.12.2026 — финальное закрытие 3 HIGH, 8 MEDIUM и 7 LOW по отчёту на `0d1b497`):** запрет `.local`/невалидных email в `registerWithPassword` и `/api/auth/join-invite`, сброс пре-захваченного `passwordHash`/сессий в `resolveMiniAppUser`, точный лимит OCR `@miniapp.horecago.local` (H-1); `isAgencyPlaceholderEmail` против перехвата и дублирования живых MiniApp-работников в `addAgencyWorker`/`updateAgencyWorker` (H-2); серверное переключение воркспейса `openMemberOrgAction` в `/join/[token]` (H-3); защита от самоблокировки при отвязке единственного мессенджера + `ConfirmForm` (M-1); строгие границы дат в `markHotelPayoutPaid` (M-2); статус `PROCESSING`, `roundMoney` и МСК в `/agency/finance` (M-3, M-4); календарь HR для `CANCELLED`/`archive` (M-5); подсветка клавиатурного курсора в `AddressAutocomplete` (M-6); `CANCELLED` до `REJECTED` в видах работника (M-7); полная навигация `<a href="/feed">` после `/register` с кодом (M-8); round-trip валидация `parseMskDateStart/End`, `isFinite`/`isNaN` проверки FormData, копирайт `REGISTER_VERIFY`, снятие будущих смен при `BLACKLIST` в чекауте, DB-определение агентства в `inviteRecommendedWorker`, изоляция ошибок и `CANCELLED` в `AgencyShiftsBoard`, `router.refresh()` в `WorkspaceSwitcher`, МСК в `hr/timesheet/actions.ts` и `ADMIN` во всех алертах/отчётах.
- **Волна 7 (`2e0caf8` — Конкурентность, биллинг `DAILY` и загрузка сканов агентством):** атомарные `hireApplication`/подача/отзыв, единый контракт `Shift.payment` для `DAILY` (итоговая за всю смену по факту чекинов), загрузка сканов агентством без отдельного онлайн-согласия работника (раздел 5 в `WorkerEditorModal.tsx`), защита `Jump.Finance` от неверифицированных агентств, `tests/wave7-concurrency-billing-audit.test.ts` (`85/85`, `540/540`).
- **Волна 8 (`a8d19bb` — Объединённый аудит финансов, безопасности, UX-тупиков и рантайма):**
  - Финансы и гонки: финансовый снапшот в `Application` (`snapshotHourlyRate`, `snapshotVatRate`, `snapshotCommissionPct`, `snapshotDepartmentName`, `snapshotServiceName`), блокировка `Shift` при `hiredCount > 0`, защита от подмены ставки `expectedQuotedHourlyRate` (`RATE_CHANGED`), запрет самонайма/самоотзыва (`SELF_HIRE`), запрет перезаписи опубликованных отзывов и пре-шифт чекина, `plannedHoursOf` `12 ч/сут` для `DAILY` без `workHoursPerDay` + динамический лимит часов, атомарные `cancelShift`, `declineInvitation` и `import-bruno` (с `plannedMinutes` и `shiftStart <= now`), `OWNER`/`ADMIN` для `PAID` агентства.
  - Безопасность: `linkAgencyToHotel`/`toggleAgencyLink` закрыты под `requirePlatformAdmin()` с UI в `/admin/orgs`; понижение предсозданных `Representation(ACTIVE)` при независимом `LOGIN`; `BLACKLIST` снимается только с `SECURITY`; `org.verified` в `runCandidateVerification`; убраны клиентские `jumpContractorId`/`npdStatus` из `FormData`; проверка `uploadedById` в `deleteAgencyWorkerDocument`; полные гарды в `inviteRecommendedWorker`.
  - UX и рантайм: автовозврат СБ `REVISION → PENDING` (`resubmitRevisionClearances`) + уведомление прямых самозанятых при `REVISION`; сброс забытого пароля `PASSWORD_RESET` в `PasswordSection` + `/auth/verify`; фикс `WorkspaceSwitcher`, `createSession`, `/admin/orgs` редиректа, кнопки отзыва `AGENCY`-заявки, уведомления HR при авто-найме, `/workers?shift` для `DAILY`, `?error=shift_started`; `lib/uploads.ts` (`getUploadsDir()`) и `?.trim() ||` для env-переменных, фикс `VAPID_PUBLIC_KEY` на `/notifications`, типобезопасный YandexGPT OCR, честный текст предпроверки паспорта, обрезка Telegram HTML до `escapeHtml`, `revalidatePath` в уведомлениях, `/i` в `metro-input.ts`; добавлен `tests/wave8-unified-audit.test.ts` (**86/86 файлов, 547/547 тестов зелёные**).

## 5. Проверенные тестовые аккаунты на проде (без паролей)
- HR-агентство: `bigimo.ru@ya.ru` (`Рекрут Тест агентство`, orgId `cmxbmtwzx00008jy36fe57bhn`).
- Исполнитель: `snezon@ya.ru` (`Снежана`, `+79269468011`).
