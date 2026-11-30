# Темы самолётика — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Девять тем самолётика (бумажный + восемь новых) и выбор темы или «Случайной» в попапе.

**Architecture:** Темы — данные в `web/themes.js` (классический скрипт, кладёт `globalThis.PLANE_THEMES`),
один движок полёта в `web/plane.js`, перенесённый из макета. Настройка `planeTheme` живёт в
`chrome.storage.sync`; `background.js` разрешает её (включая `random`) в конкретный id и кладёт в announcement,
`overlay.js` передаёт id в сообщении `start-flight`. Попап получает вкладку «Самолётик» с сеткой миниатюр.

**Tech Stack:** Chrome MV3, ванильный JS (ES-модули в расширении, классические скрипты в анимации), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-27-plane-themes-design.md`. Эталон вида и поведения каждой темы —
`docs/mockups/plane-themes.html` (SVG, стили баннеров, параметры полёта, эффекты переносить оттуда).

## Global Constraints

- Id тем ровно такие и в таком порядке: `paper`, `rocket`, `biplane`, `airship`, `notebook`, `pixel`, `ufo`, `bee`, `xmas`. Значение настройки «Случайная» — `random`.
- По умолчанию и при любом неизвестном id — `paper` (нынешний бумажный самолётик, SVG как сейчас в `web/index.html`).
- Ключ настройки: `planeTheme` в `chrome.storage.sync`.
- Источник анимации — `web/`. Файлы в `extension/overlay/` (plane.html/js/css, themes.js) правятся только через `npm run sync`, руками не трогать.
- Оверлей прозрачный: фон неба темы (`theme.sky`) ставится только в демо-режиме и в миниатюрах попапа.
- `prefers-reduced-motion`: аппарат скрыт, только баннер по центру сверху на 6 с — как сейчас, но баннер в стиле темы.
- Ограничения длины текста (title 140, time 20, label 40) и проверка источника сообщений в `plane.js` сохраняются.
- **Не коммитить.** В рабочей копии лежит большая незакоммиченная работа по календарям в тех же файлах (`background.js`, `i18n.js`, `popup.*`, `overlay.js`). Коммиты — только по решению пользователя после всей работы.
- Тесты: `npm test` (= `node --test tests/*.test.mjs`) должен оставаться зелёным после каждой задачи.

## Review Focus

- Vercel со старой версией получает `planeTheme` и игнорирует его → летит бумажный, ничего не падает. Тест не нужен (старый код), но в README написать про передеплой (Task 6).
- Неизвестный/пустой/вредный `planeTheme` в сообщении (`'__proto__'`, `'<img>'`, `undefined`) → `paper`. Тест в Task 2 (`findPlaneTheme`).
- В `storage.sync` лежит мусор (`'foo'`, число) → настройка читается как `paper`, а попап отмечает «Бумажный». Тест в Task 1.
- Два аппарата на одной странице (миниатюры в попапе) с одинаковыми id градиентов → сломанные заливки. SVG-фабрика всегда получает уникальный префикс; тест в Task 2 проверяет, что разметка с разными префиксами не делит id.
- Наборы id в `lib/plane-themes.js` и `web/themes.js` разъехались → тема не выбирается или не рисуется. Тест в Task 2 сравнивает оба списка.

---

### Task 1: Настройка темы в расширении

**Files:**
- Create: `extension/lib/plane-themes.js`
- Test: `tests/plane-themes.test.mjs`

**Interfaces:**
- Produces:
  - `PLANE_THEME_IDS: string[]` — девять id в порядке из Global Constraints.
  - `DEFAULT_PLANE_THEME = 'paper'`, `RANDOM_PLANE_THEME = 'random'`.
  - `normalizePlaneThemeSetting(value: unknown): string` — id из списка или `'random'`, иначе `'paper'`.
  - `getPlaneThemeSetting(): Promise<string>` — читает `planeTheme` из `chrome.storage.sync`, нормализует.
  - `savePlaneThemeSetting(value: string): Promise<void>` — пишет только нормализуемые значения (`id` или `random`), мусор игнорирует.
  - `resolvePlaneTheme(setting: string, random = Math.random): string` — `random` → `PLANE_THEME_IDS[Math.floor(random() * 9)]`, иначе `normalizePlaneThemeSetting(setting)`, но `random` никогда не возвращает.

- [ ] **Step 1: Write the failing tests** в `tests/plane-themes.test.mjs`:
  - `normalizes unknown settings to paper`: `normalizePlaneThemeSetting` для `'rocket'` → `'rocket'`, `'random'` → `'random'`, `'foo'`, `undefined`, `42`, `'__proto__'` → `'paper'`.
  - `resolves random to a concrete theme`: `resolvePlaneTheme('random', () => 0)` → `'paper'`, `() => 0.999` → `'xmas'`, `() => 0.5` → `PLANE_THEME_IDS[4]`; `resolvePlaneTheme('bee')` → `'bee'`; `resolvePlaneTheme('foo')` → `'paper'`.
  - `reads and saves the setting in sync storage`: подменить `globalThis.chrome = { storage: { sync: memoryStorage() } }` (как в `tests/calendar-background.test.mjs`); пусто → `'paper'`; `save('ufo')` → `get` → `'ufo'`; `save('junk')` не меняет значение; в storage напрямую `{ planeTheme: 'junk' }` → `get` → `'paper'`.
- [ ] **Step 2: Run** `node --test tests/plane-themes.test.mjs` — FAIL (модуля нет).
- [ ] **Step 3: Implement** `extension/lib/plane-themes.js` по Interfaces. Проверка принадлежности — `PLANE_THEME_IDS.includes(value)`, не `in`-объект (из-за `__proto__`).
- [ ] **Step 4: Run** `node --test tests/plane-themes.test.mjs` — PASS; `npm test` — PASS.

### Task 2: Данные тем для анимации

**Files:**
- Create: `web/themes.js`
- Modify: `scripts/sync-plane.mjs` (добавить `{ sourcePath: 'web/themes.js', destinationPath: 'extension/overlay/themes.js' }`)
- Test: `tests/plane-themes.test.mjs` (дополнить)

**Interfaces:**
- Consumes: `PLANE_THEME_IDS` из Task 1 (только в тесте).
- Produces (глобалы, классический скрипт без `import/export`, обёрнут в IIFE):
  - `globalThis.PLANE_THEMES: Theme[]` в порядке `PLANE_THEME_IDS`.
  - `globalThis.findPlaneTheme(id: unknown): Theme` — тема по id или тема `paper`.
  - `Theme`: `{ id, sky: string /* CSS background */, size: [w, h], tail: [x, y] /* в единицах viewBox 120×60 */, speed, wobble, wave, waveLen, rotate, bob, flutter, ropeGap, pixel, smoke, snow, lights, rope: { sag, straight, strokes: [{ color, width, dash?, glow? }] }, svg(prefix: string): string }` — поля и значения как в макете; у отсутствующих в макете полей дефолты движка: `wobble .035`, `wave 12` (на весь экран ×1.4 → для `paper` взять `wave: 16`, чтобы совпало с нынешней амплитудой ≈22px), `waveLen 420`, `rotate 1`, `flutter 1.1`, `ropeGap 34`.
  - `paper`: SVG — текущий из `web/index.html` (id градиентов через префикс), `size [100, 50]`, `tail [8.4, 33.6]` (= нынешний `PLANE_TAIL_OFFSET_PX {x:-43, y:3}`), трос как нынешние `ROPE_STROKES`, `sky` — нынешний фон демо-режима из `plane.css`.
  - Остальные восемь — из `THEMES` в `docs/mockups/plane-themes.html` (включая `pixelSvg` и `PIXEL_MAP`), с `sky` из соответствующих `.sky-*` правил. Для `pixel` облака из `::before/::after` в `sky` не переносить — достаточно градиента.

- [ ] **Step 1: Write the failing tests** (загрузка: `vm.runInNewContext(await readFile('web/themes.js'), context)` с `context = {}`; глобалы читать из `context`):
  - `animation themes match the extension theme list`: `context.PLANE_THEMES.map(t => t.id)` deep-equal `PLANE_THEME_IDS`.
  - `findPlaneTheme falls back to paper`: для `'rocket'` → id `'rocket'`; для `undefined`, `'<img>'`, `'__proto__'`, `'constructor'` → id `'paper'`.
  - `svg ids are scoped by prefix`: для каждой темы `svg('a-')` и `svg('b-')`: все `id="…"` из первой начинаются с `a-`, из второй — с `b-`, и каждая `url(#…)` ссылается на id с тем же префиксом.
  - `every theme has a rope anchor inside its box`: `0 ≤ tail[0] ≤ 120`, `0 ≤ tail[1] ≤ 60`, `rope.strokes.length ≥ 1`.
- [ ] **Step 2: Run** `node --test tests/plane-themes.test.mjs` — FAIL.
- [ ] **Step 3: Implement** `web/themes.js` и строку в `scripts/sync-plane.mjs`.
- [ ] **Step 4: Run** `node --test tests/plane-themes.test.mjs` — PASS.

### Task 3: Движок полёта с темами

**Files:**
- Modify: `web/index.html`, `web/plane.js`, `web/plane.css`
- Then: `npm run sync`

**Interfaces:**
- Consumes: `globalThis.findPlaneTheme` (Task 2).
- Produces: `plane.js` принимает в `start-flight` поле `planeTheme: string`; демо-режим понимает `?theme=<id>`.

- [ ] **Step 1: `web/index.html`** — убрать инлайн `<svg id="paper-plane">`, оставить `<div id="plane" class="plane" hidden aria-hidden="true"></div>`; подключить `<script src="themes.js"></script>` перед `plane.js`; подсказку демо-режима дополнить `&theme=…`.
- [ ] **Step 2: `web/plane.js`** — перенести логику `fly()` из макета в `startFlight(flightOptions)`, сохранив всё нынешнее поведение: размеры канваса по viewport, `ROPE_LENGTH`-логика заменяется на `|tail.x| + ropeGap`, скорость `clamp(innerWidth / 5, 260, 420) * theme.speed`, базовая линия и разнос проходов как в нынешнем `createFlightPath` (амплитуда `Math.min(theme.wave * 1.4, viewportHeight * 0.05)`), два прохода для `at-start`, `freezeAtSeconds`, `finishFlight` + `flight-finished`. На каждый полёт: `theme = findPlaneTheme(flightOptions.planeTheme)`, `planeElement.innerHTML = theme.svg(uniquePrefix)`, размеры и `transform-origin` из `theme.size`, `bannerElement.className = 'banner b-' + theme.id` (+ `is-at-start`). Эффекты `smoke`, `snow` (снежинки по всему viewport только во время полёта), `lights`, `pixel` (сетка 4px, без поворота и скоса), `bob`, `rope.glow/dash/straight` — как в макете. В обработчике сообщения добавить `planeTheme: String(flightRequest.planeTheme || '')`. Демо-режим: `planeTheme` из `?theme=`, фон `document.body.style.background = theme.sky`.
- [ ] **Step 3: `web/plane.css`** — правила `.plane` (вместо `.paper-plane`, `filter` тот же), `.plane svg { display:block; width:100%; height:100%; overflow:visible }`, keyframes `spin/flick/flap/blink/pxprop` и классы `.spin/.flame/.flap/.blink/.pxprop` из макета, стили баннеров `.b-rocket … .b-xmas` из макета. `.b-paper` — нынешний стиль без изменений. Фон `body.is-demo-mode` удалить (его теперь задаёт тема).
- [ ] **Step 4: Run** `npm run sync`, затем `npm test` — PASS (`git diff --stat extension/overlay` показывает изменения только в plane.html/js/css и новый themes.js).
- [ ] **Step 5: Manual check** — открыть `web/index.html?theme=<id>` во встроенном браузере для каждой из девяти тем и `?kind=at-start&theme=xmas&freezeAt=3`: аппарат, трос и баннер выглядят как в макете, баннер не прилипает к аппарату, второй проход для `at-start` идёт ниже. `?theme=junk` — бумажный.

### Task 4: Тема в announcement и overlay

**Files:**
- Modify: `extension/background.js` (`buildAnnouncement`, ~строка 107), `extension/overlay/overlay.js` (сообщение `start-flight`, ~строка 60)
- Test: `tests/calendar-overlay.test.mjs` (новый тест рядом), `tests/calendar-background.test.mjs` (одна проверка)

**Interfaces:**
- Consumes: `getPlaneThemeSetting`, `resolvePlaneTheme` (Task 1).
- Produces: announcement получает поле `planeTheme: string` (всегда конкретный id, не `random`); `start-flight` несёт `planeTheme`.

- [ ] **Step 1: Write the failing tests:**
  - в `tests/calendar-overlay.test.mjs` — `the overlay forwards the plane theme to the animation`: тот же vm-сетап, что в существующем тесте, session c `planeTheme: 'ufo'`; после `animation-ready` от своего origin `output[0].message.planeTheme === 'ufo'`.
  - в `tests/calendar-background.test.mjs` — в существующий сценарий доставки положить в `sync` `{ planeTheme: 'bee' }` и проверить, что сохранённый в `storage.session` announcement (ключ `overlay:*`) имеет `planeTheme === 'bee'`. Если существующий тест не даёт до него добраться без перестройки — отдельный минимальный тест через `show-plane-preview`.
- [ ] **Step 2: Run** `node --test tests/calendar-overlay.test.mjs tests/calendar-background.test.mjs` — FAIL.
- [ ] **Step 3: Implement** — в `buildAnnouncement` добавить `planeTheme: resolvePlaneTheme(await getPlaneThemeSetting())`; в `overlay.js` деструктурировать и передать `planeTheme`. Календарь и предпросмотр получают тему автоматически, т.к. идут через `buildAnnouncement`.
- [ ] **Step 4: Run** `npm test` — PASS.

### Task 5: Вкладка «Самолётик» в попапе

**Files:**
- Create: `extension/popup/themes.js`
- Modify: `extension/popup/popup.html`, `extension/popup/popup.js`, `extension/popup/popup.css`, `extension/lib/i18n.js`
- Test: `tests/theme-picker.test.mjs`

**Interfaces:**
- Consumes: `PLANE_THEME_IDS`, `RANDOM_PLANE_THEME`, `getPlaneThemeSetting`, `savePlaneThemeSetting` (Task 1); `globalThis.PLANE_THEMES` через side-effect `import '../overlay/themes.js'` (Task 2, после `npm run sync`).
- Produces: `mountThemePicker(document, { getSetting: () => Promise<string>, saveSetting: (id) => Promise<void>, getTranslate: () => translate }): { render(): Promise<void> }`.

- [ ] **Step 1: i18n** — ключи во всех трёх языках (тест `every language has the same translation keys` должен остаться зелёным):

  | key | ru | en | zh |
  |---|---|---|---|
  | `planeTab` | Самолётик | Plane | 飞机 |
  | `themePickerLabel` | Тема самолётика | Plane theme | 飞机主题 |
  | `themePaper` | Бумажный | Paper | 纸飞机 |
  | `themeRocket` | Ракета | Rocket | 火箭 |
  | `themeBiplane` | Кукурузник | Biplane | 双翼机 |
  | `themeAirship` | Дирижабль | Airship | 飞艇 |
  | `themeNotebook` | Тетрадка | Notebook | 笔记本 |
  | `themePixel` | Пиксели | Pixel | 像素 |
  | `themeUfo` | НЛО | UFO | 飞碟 |
  | `themeBee` | Шмель | Bumblebee | 熊蜂 |
  | `themeXmas` | Новогодний | Holiday | 新年 |
  | `themeRandom` | Случайная | Random | 随机 |

  Ключ названия: `'theme' + id[0].toUpperCase() + id.slice(1)`.
- [ ] **Step 2: Write the failing tests** в `tests/theme-picker.test.mjs` (фейковые элементы как в `tests/calendar-popup.test.mjs`; `globalThis.PLANE_THEMES` выставляется импортом `../extension/overlay/themes.js`):
  - `renders ten tiles with translated names`: после `render()` в `#theme-picker` 10 плиток: девять в порядке `PLANE_THEME_IDS` и последняя `random`; подписи для `en` = `Paper … Holiday, Random`.
  - `marks the saved theme and saves on click`: `getSetting` → `'rocket'`; у плитки `rocket` `aria-checked === 'true'`, у остальных `'false'`; клик по `bee` → `saveSetting` вызван с `'bee'`, отметка переехала на `bee`.
  - `falls back to paper for a junk setting`: `getSetting` → `'junk'` → отмечена `paper`.
- [ ] **Step 3: Run** `node --test tests/theme-picker.test.mjs` — FAIL.
- [ ] **Step 4: Implement:**
  - `popup.html`: четвёртая кнопка вкладки `plane-tab` (`aria-controls="plane-panel"`, `data-i18n-text="planeTab"`) и панель `<section id="plane-panel" class="popup-panel" role="tabpanel" aria-labelledby="plane-tab" hidden>` с `<div id="theme-picker" class="theme-picker" role="radiogroup" data-i18n-aria-label="themePickerLabel"></div>` и кнопкой `<button id="theme-preview-button" class="preview-button" type="button" data-i18n-text="previewButton">`.
  - `themes.js`: плитка — `button role="radio"` с `aria-checked`, внутри миниатюра (`div` с `style.background = theme.sky`, SVG через `theme.svg('thumb-' + id + '-')`) и подпись. Плитка `random` — без SVG, значок «?» на нейтральном фоне. Клик: `saveSetting(id)`, обновить `aria-checked`. Клавиатура: плитки — обычные кнопки в порядке Tab, Enter/Space выбирает (стрелочную навигацию не делаем).
  - `popup.js`: смонтировать пикер (не в окне из контекстного меню), перерисовывать подписи при смене языка там же, где перерисовываются остальные тексты; обработчик предпросмотра вынести в функцию и повесить на обе кнопки.
  - `popup.css`: сетка 3 колонки, плитка ~96×64 миниатюра + подпись, выбранная — рамка акцентным цветом попапа.
- [ ] **Step 5: Run** `npm test` — PASS.
- [ ] **Step 6: Manual check** — загрузить распакованное расширение (`extension/`) в Chrome, открыть попап → «Самолётик»: десять плиток, выбор сохраняется после закрытия попапа, «Посмотреть» на обычном сайте показывает выбранную тему; при «Случайной» несколько предпросмотров дают разные темы.

### Task 6: README и финальная проверка

**Files:**
- Modify: `README.md`

- [ ] **Step 1:** В README в описании возможностей — одна строка про темы и «Случайную»; в разделе деплоя — что после изменения тем нужно `npm run sync` и `npx vercel --prod`, иначе ручные напоминания показывают бумажный самолётик; в дереве файлов — `web/themes.js`, `extension/lib/plane-themes.js`, `extension/popup/themes.js`.
- [ ] **Step 2: Run** `npm run sync && npm test` — PASS; `diff -r --exclude=vercel.json web extension/overlay` показывает отличия только в именах `index.html`/`plane.html` и в `overlay.html`/`overlay.js` (нет расхождений в содержимом plane-файлов и `themes.js`).
- [ ] **Step 3:** Сообщить пользователю: что сделано, что Vercel нужно передеплоить, и спросить про коммит (с учётом незакоммиченной календарной работы).
