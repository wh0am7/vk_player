# Архитектурный бриф кодовой базы Zalupify (VK Desktop Player)

---

## 1. Назначение и технологический стек

**Назначение:** Настольный плеер для прослушивания музыки ВКонтакте (`vk.com/audios`) в изолированном десктопном окружении без лишнего UI соцсети, с интеграцией Discord Rich Presence (отображение статуса «Слушает», прогресс-бара, обложек), поддержкой системного трея, мультимедийных клавиш клавиатуры, Windows Thumbar-кнопок, компактного Always-on-Top мини-плеера и встроенного модуля текстов песен Genius/LRCLIB с синхронизацией строк и аннотациями.

**Ключевые зависимости (`package.json`):**
* `electron`: `^44.9.2` (Chromium ~131, Node.js ~22).
* `discord-rpc`: `^4.0.1` (IPC транспорт с Discord Desktop клиентом через Windows Named Pipes `\\?\pipe\discord-ipc-0..9`).

**Точки входа и скрипты:**
* Точка входа приложения: `src/main/main.js`.
* `npm start` / `start.bat`: запуск через `electron .`.
* `npm run generate:assets`: запуск `electron scripts/generate-assets.js` (генерация PNG/SVG иконок приложения и трея).

---

## 2. Архитектура Electron и межпроцессное взаимодействие (IPC)

### 2.1. Схема разделения процессов

```
+-----------------------------------------------------------------------------------+
|                                MAIN PROCESS (Node.js)                             |
|  - main.js (Окна, жизненный цикл, хоткеи, Thumbar, AdBlock webRequest)            |
|  - discord.js (Discord RPC Client)       - tray.js (Системный трей Windows)       |
|  - genius.js (Парсинг Genius + LRCLIB)   - settings.js (Хранилище settings.json)  |
|  - logger.js (Запись logs.txt)                                                    |
+-------------------------+-----------------------------------+---------------------+
                          |                                   |
              ipcMain / ipcRenderer               ipcMain / ipcRenderer
                          |                                   |
+-------------------------v-------------------+  +------------v---------------------+
|      RENDERER PROCESS: Main Window          |  |   RENDERER PROCESS: Mini-Player  |
|  - src/renderer/index.html                  |  |  - src/renderer/miniplayer.html  |
|  - src/renderer/preload-titlebar.js         |  |  - src/renderer/preload-titlebar |
|  - src/renderer/index.js (Titlebar & HUD)   |  |  - src/renderer/miniplayer.js    |
|                                             |  +----------------------------------+
|  +---------------------------------------+  |
|  | <webview id="vkWebview">              |  |
|  |   Partition: "persist:vk_music"       |  |
|  |   Preload: src/injected/preload-vk.js |  |
|  |   CSS: src/injected/vk-style.css      |  |
|  |   Guest page: https://vk.com/audios   |  |
|  +---------------------------------------+  |
+---------------------------------------------+
```

### 2.2. Создаваемые окна

1. **`mainWindow`** (`BrowserWindow`):
   * Размеры: берутся из `settings.json` (`windowBounds`, по умолчанию `1260x840`, минимум `840x520`).
   * Свойства: `frame: false`, `titleBarStyle: 'hidden'`, `transparent: true`, `backgroundColor: '#00000000'`, `backgroundMaterial: 'acrylic'`.
   * WebPreferences: `preload: src/renderer/preload-titlebar.js`, `webviewTag: true`, `contextIsolation: true`, `nodeIntegration: false`.
   * Содержимое: `src/renderer/index.html` (кастомный стеклянный заголовок + HUD управления воспроизведением + тег `<webview>` с `partition="persist:vk_music"`).

2. **`miniPlayerWindow`** (`BrowserWindow`):
   * Размеры: по умолчанию `380x146` (в свернутом виде) и `380x390` (с раскрытым плейлистом).
   * Свойства: `resizable: false`, `alwaysOnTop: true`, `frame: false`, `transparent: true`, `skipTaskbar: false`.
   * WebPreferences: `preload: src/renderer/preload-titlebar.js`, `contextIsolation: true`.
   * Содержимое: `src/renderer/miniplayer.html`.

3. **`authWindow`** (`BrowserWindow`, создается по требованию):
   * Назначение: изолированное окно входа через VK ID / OAuth (`https://vk.com/login`).
   * WebPreferences: разделяет сессию через `partition: 'persist:vk_music'`. При успешном логине (редирект на `/feed`, `/audios`, `/im`) закрывается через 1 секунду и перенаправляет плеер на audios.

### 2.3. Таблица ключевых IPC каналов

| Канал | Направление | Аргументы / Payload | Назначение |
| :--- | :--- | :--- | :--- |
| `player:track-update` | Webview -> Main -> All Renderers | `track` (`{ title, artist, duration, currentTime, isPlaying, coverUrl, isFavorite, repeatState, shuffleState, ... }`) | Передача состояния текущего трека в HUD, мини-плеер, Discord RPC и Трей. |
| `player:playlist-update` | Webview -> Main -> All Renderers | `playlist` (`Array<{ id, fullId, title, artist, duration, coverUrl }>`)| Обновление очереди / треклиста плеера. |
| `player:command` | Renderer / Main -> Webview | `command, args` (`'command:play-pause'`, `'command:next'`, `'command:seek'`, `'command:volume'`, `'command:play-track'`) | Выполнение действий воспроизведения на странице VK. |
| `window:minimize` | Renderer -> Main | — | Сворачивание основного окна. |
| `window:maximize` | Renderer -> Main | — | Переключение maximize/restore основного окна. |
| `window:close` | Renderer -> Main | — | Скрытие в трей (если `closeToTray: true`) или `app.quit()`. |
| `window:toggle-miniplayer` | Renderer -> Main | — | Переключение между основным окном и компактным мини-плеером. |
| `window:resize-miniplayer` | Renderer -> Main | `expanded` (`boolean`) | Изменение высоты мини-плеера (146px ⇄ 390px) для выезжающего ящика плейлиста. |
| `settings:get` | Renderer <-> Main (invoke) | — | Возвращает текущий объект настроек `settings.json`. |
| `settings:save` | Renderer <-> Main (invoke) | `newSettings` (`object`) | Сохранение настроек в `settings.json`. |
| `genius:search` | Webview <-> Main (invoke) | `{ query, title, artist }` | Поиск песни на Genius API / HTML scraping. |
| `genius:lyrics` | Webview <-> Main (invoke) | `{ url }` | Скрейпинг текста и разметки аннотаций со страницы Genius. |
| `genius:annotation` | Webview <-> Main (invoke) | `{ id }` | Загрузка расшифровки аннотации через `https://genius.com/api/referents/...`. |
| `genius:sync` | Webview <-> Main (invoke) | `{ title, artist, duration }` | Получение синхронизированного по таймингам LRC-текста из LRCLIB API. |
| `app:get-custom-css` | Renderer <-> Main (invoke) | — | Чтение содержимого `src/injected/vk-style.css`. |
| `app:log` | Any -> Main | `level, message` | Запись логов гостей и рендереров в общий `logs.txt`. |

---

## 3. Модули Main Process (`src/main/`)

### `src/main/main.js`
**Назначение:** Корневой контроллер жизненного цикла Electron-приложения, регистрация одиночного инстанса (`requestSingleInstanceLock`), создание окон (`mainWindow`, `miniPlayerWindow`, `authWindow`), перехват сетевых запросов аудиорекламы VK (`session.webRequest.onBeforeRequest`), блокировка Geolocation API, регистрация глобальных мультимедийных клавиш (`MediaPlayPause`, `MediaNextTrack`, `MediaPreviousTrack`), кнопок миниатюры Windows Taskbar (Thumbar).
**Ключевые функции:**
* `sendToActivePlayer(command, args)`: отправка IPC-команды в webview главного окна.
* `createMainWindow()`: конфигурация и запуск главного окна.
* `createMiniPlayerWindow()`: создание плавающего мини-окна.
* `openAuthWindow(targetUrl)`: открытие независимого окна авторизации VK ID.
* `updateThumbarButtons(isPlaying)`: установка иконок Play/Pause/Prev/Next в таскбаре Windows.
* `registerMediaShortcuts()`: биндинг глобальных хоткеев через `globalShortcut`.

### `src/main/discord.js`
**Назначение:** Клиент Discord Rich Presence через Named Pipes с оптимизированным троттлингом (не спамит сокет при посекундных тиках, обновляется строго при смене трека, паузе/воспроизведении, появлении длительности или перемотке > 3 сек).
**Экспорт:** Класс `DiscordManager`.
* `constructor(settingsManager)`
* `init()`: подключение к Discord RPC (`clientId = '811605226461069322'`), детектирование прав доступа `EPERM` (когда Discord запущен от Администратора).
* `updateActivity(track)`: отправка состояния активности типа `2` (`LISTENING` — статус «Слушает» в Discord) с таймстампами `startTimestamp` / `endTimestamp`, обложкой и кнопкой «Слушать в Zalupify».
* `clearActivity()`: сброс активности при остановке трека.
* `disconnect()` / `toggle(enabled)`: ручное включение/отключение RPC.

### `src/main/genius.js`
**Назначение:** Node-слой взаимодействия с сервисами Genius и LRCLIB в обход CORS веб-страницы.
**Экспорт:** `{ registerIpcHandlers(ipcMain) }`.
* Внутренние методы:
  * `searchSong(track)`: поиск страницы песни в Genius через API `https://genius.com/api/search/multi` с алгоритмом похожести названий (`similarity`) и отбором версий (remix, slowed, instrumental).
  * `scrapeLyrics(url)`: загрузка HTML трека с Genius, парсинг контейнеров `[data-lyrics-container="true"]`, очистка от мусора и извлечение ссылок референтов (`/referents/...`).
  * `findTimings(track)`: запрос к `https://lrclib.net/api/search` или `/get` для получения синхронизированного построчного LRC-текста песни.
  * Регистрация хэндлеров: `genius:search`, `genius:lyrics`, `genius:annotation`, `genius:sync`.

### `src/main/tray.js`
**Назначение:** Иконка в системном трее Windows с контекстным меню и индикатором воспроизведения.
**Экспорт:** Класс `TrayManager`.
* `constructor(mainWindow, miniPlayerWindow, playerController, discordManager, settingsManager)`
* `getTrayIcon(isPlaying)`: возвращает `assets/tray-playing.png` (с зеленой точкой активности) или `assets/tray.png`.
* `updateTrack(track)`: динамическое обновление всплывающей подсказки (Tooltip) и лейбла текущего трека в меню.
* `updateContextMenu()`: сборка `Menu.buildFromTemplate` (Play/Pause, Next, Prev, Скрыть/Показать окно, Мини-плеер, тоггл Discord RPC, Выход).
* `toggleWindow()` / `showWindow()`: управление видимостью окна по клику/даблклику.

### `src/main/settings.js`
**Назначение:** Синхронный менеджер персистентных настроек приложения, сохраняемых в `%APPDATA%/Zalupify/settings.json`.
**Экспорт:** Синглтон-экземпляр `SettingsManager`.
* `get(key)` / `set(key, value)`
* `setDebounced(key, value, delay = 400)`: отложенное сохранение на диск (для уровня громкости и координат окна).
* `getAll()` / `update(newSettings)` / `flush()`
* Дефолтные поля: `closeToTray: true`, `minimizeToTray: true`, `discordRpc: true`, `hardwareMediaKeys: true`, `domain: 'vk.com'`, `windowBounds`, `miniPlayerBounds`, `lastVolume: 1.0`.

### `src/main/logger.js`
**Назначение:** Файловый логгер с записью в корневой `logs.txt` проекта (с откатом в `%APPDATA%/Zalupify/logs.txt` при отсутствии прав на запись).
**Экспорт:** Синглтон-экземпляр `Logger`.
* Методы: `info(...)`, `warn(...)`, `error(...)`, `debug(...)`, `write(level, msg, ...args)`.
* `hookConsole()`: автоматический перехват `console.log`, `console.warn`, `console.error`, а также глобальных событий Node `uncaughtException` и `unhandledRejection`.
* `openLogs()`: открытие файла лога системным текстовым редактором через `shell.openPath`.

---

## 4. Внедряемые скрипты и кастомизация VK (`src/injected/`)

### `src/injected/preload-vk.js`
Скрипт прелоада для гостевой страницы VK в `<webview>`. Работает в изолированном контексте веб-страницы.

**Перехват HTML5 Audio и DOM-событий:**
* Переопределяет прототип `HTMLMediaElement.prototype.play`, `pause` и хукает `AudioContext` для мониторинга событий и получения аудиоданных для анализатора частот.
* Посекундный таймер и `timeupdate` считывают `currentTime`, `duration`, `volume`, название трека, исполнителя, обложку и флаг `isPlaying`.
* `broadcastTrackUpdate()`: упаковывает состояние трека и шлет его в Main process через `ipcRenderer.send('player:track-update', ...)`.
* `collectAndSendPlaylist()`: парсит видимый DOM-список треков со страницы VK и отправляет через `ipcRenderer.send('player:playlist-update', ...)`.

**Исполнение внешних команд управления (`ipcRenderer.on`):**
* Слушает команды `command:play-pause`, `command:next`, `command:prev`, `command:seek`, `command:volume`, `command:play-track`, `command:lyrics`, `command:queue` и эмулирует клики по скрытым нативным элементам управления плеера VK (`domClick(...)`).

**Модуль Genius / LRCLIB Lyrics (`vkGeniusState`):**
* `unifyLyricsModal()`: находит нативное модальное окно текста песни VK (`.vkitInternalModalBox:has(...)`), очищает его от мусора, центрирует (`position: fixed; width: 490px`), монтирует кастомный тулбар табов (`#vk-lyrics-top-bar`) с кнопками переключения «Оригинал» / «Genius | ♪ (Караоке)» и контроллером размера шрифта `[ A- 15px A+ ]`.
* `vkGeniusRenderLyrics(parsed, contentHolder, alignment)`: выводит форматированный текст Genius, выделяет кликабельные аннотации (`.vk-annotation-group`, `.vk-annotated-inline`), сопоставляет тайминги строк LRCLIB для режима караоке (автоскролл и подсветка активной строки).
* `vkGeniusShowAnnotation(refId, anchorEl)`: создает всплывающую панель пояснения Genius под текстом с изолированным крестиком `.vk-annotation-x-btn`.

**Защита кликов и FOUC:**
* Глобальный capture-перехватчик кликов (`document.addEventListener('click', ..., true)`) закрывает модалку при клике на оверлей, но защищен от закрытия при клике на аннотацию Genius (`if (e.target.closest('.vk-annotation-box, .vk-annotation-x-btn, ...')) return;`).

### `src/injected/vk-style.css`
Внедряемая CSS-таблица стилей (инжектится в DOM страницы VK как `<style id="zalupify-custom-css">`):
* Полностью скрывает левое меню VK, верхний стандартный хэдер сайта, сайдбары, футеры, баннеры подписок и рекламу (`display: none !important`).
* Трансформирует веб-страницу в чистый развернутый полноэкранный каталог музыки.
* Реализует оформление модального окна текста песни: фиксированный размер `width: 490px; height: 640px; position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%)`, стеклянная подложка Liquid Glass (`backdrop-filter: blur(35px) saturate(200%)`), неоновые акценты активных кнопок табов (синее свечение для «Оригинал», желтое фирменное свечение для «Genius») и скрытие стандартных скроллбаров.

---

## 5. UI и Renderer-слой (`src/renderer/`)

### 5.1. Главный интерфейс (`index.html`, `index.js`, `index.css`)

**`index.html`**:
* Верхний бар `#titlebar` (54px): логотип Zalupify, навигация (Назад, Вперед, Обновить, Кнопка перехода в «Моя музыка»), центральный HUD (обложка, название, автор, кликабельный прогресс-бар с превью времени и draggable-скруббингом, кнопки воспроизведения, иконки Shuffle, Repeat, Добавить в аудиозаписи, Текст песни, Очередь, Слайдер громкости с тултипом процентов, кнопка вызова мини-плеера, настройки, кнопки свернуть/развернуть/закрыть).
* Основная область `<main class="content-view">`: содержит `<webview id="vkWebview">` с гостевой страницей VK.
* Модальное окно настроек (`#settingsModal`): переключатели Close to tray, Minimize to tray, Discord RPC, Мультимедийные клавиши, выбор домена (`vk.com`/`vk.ru`), кнопка сброса кэша и авторизации (`app:clear-session`), кнопка открытия логов.

**`index.js`**:
* Инициализирует слушатели элементов HUD и модалки настроек.
* Управляет двусторонней связью с `<webview>`: слушает события `ipc-message` от вебвью и ретранслирует команды в него через `vkWebview.send(...)`.
* Обеспечивает плавное перетаскивание ползунка таймлайна без дёргания (freeze трека на время драга с коммитом `seek` по событию `pointerup`).

**`index.css`**:
* Дизайн-система интерфейса: Glassmorphism / Acrylic тёмная тема (`#12131A`), кастомные слайдеры, градиенты, анимация эквалайзера и всплывающие подсказки.

### 5.2. Компактный мини-плеер (`miniplayer.html`, `miniplayer.js`, `miniplayer.css`)

**`miniplayer.html`**: компактный оверлей (размер по умолчанию `380x146`), всегда поверх всех окон (`alwaysOnTop`).
* Верхний бар: иконка разворачивания полноразмерного окна, кнопка открытия выезжающего списка треков (`btnToggleTracklist`), кнопка закрытия.
* Инфо-блок: круглая обложка с вращением при воспроизведении, бегущие строки названия и исполнителя, тонкий прогресс-бар.
* Нижний выезжающий ящик (`#miniTracklistDrawer`): контейнер списка треков текущей очереди с мгновенным переключением трека по клику.

**`miniplayer.js`**:
* Слушает IPC-события `renderer:track-update` и `renderer:playlist-update`.
* При клике на иконку списка отправляет в Main `window:resize-miniplayer` (увеличение высоты окна до 390px) и заполняет треклист.

**`miniplayer.css`**: ультракомпактная верстка с размытием заднего фона и аккуратным скроллбаром.

### 5.3. Прелоад рендерера (`preload-titlebar.js`)

Мост безопасности через `contextBridge.exposeInMainWorld('electronAPI', { ... })`:
* Управление окном: `minimize()`, `maximize()`, `close()`.
* Управление плеером: `playPause()`, `next()`, `prev()`, `seek(time)`, `volume(val)`, `playTrack(trackData)`.
* Подписки: `onWindowStateChange(cb)`, `onDiscordStatus(cb)`, `onTrackUpdate(cb)`, `onPlaylistUpdate(cb)`, `onPlayerCommand(cb)`.
* Настройки: `getSettings()`, `saveSettings()`, `clearSession()`, `openLogs()`, `getLogPath()`.

---

## 6. Ассеты и вспомогательные скрипты

**`scripts/generate-assets.js`**:
* Автономный генератор иконок без сторонних бинарных зависимостей (типа `sharp`).
* Запускает headless Electron offscreen-окно (`offscreen: true`), рендерит векторный SVG-шаблон логотипа Zalupify и полосок эквалайзера в Canvas/DOM, делает снимок страницы через `win.webContents.capturePage()`, ресайзит и сохраняет PNG-файлы в папку `assets/`.

**Структура папки `assets/`:**
* `icon.svg` / `icon.png`: основная иконка приложения (256x256).
* `tray.svg` / `tray.png`: монохромная иконка системного трея (32x32).
* `tray-playing.png`: иконка трея с зеленым индикатором воспроизведения в верхнем углу (32x32).

---

## 7. Инструкция для будущей нейросети (Памятка разработчика)

### 7.1. Добавление новой горячей клавиши (Global Shortcut)
1. Открой `src/main/main.js` -> найди функцию `registerMediaShortcuts()`.
2. Добавь вызов `globalShortcut.register('<KeyCombination>', () => { ... })`.
3. Для отправки команды в плеер вызови соответствующий метод `playerController` или `sendToActivePlayer('command:<action>', args)`.
4. В `src/injected/preload-vk.js` зарегистрируй прием команды: `ipcRenderer.on('command:<action>', ...)`.

### 7.2. Изменение селекторов в веб-интерфейсе VK
Если VK обновил классы плеера (VK использует обфусцированные CSS-модули типа `.vkit-xxx` и `data-testid`):

1. **Элементы управления и трек:**
   * Открой `src/injected/preload-vk.js` -> функции `scrapeCurrentTrack()`, `domClick()`, `handlePlayPause()`, `handleNext()`, `handlePrev()`.
   * Добавь новые селекторы в массивы поиска перед старыми (всегда используй атрибуты `data-testid`, `aria-label`, роли `role="slider"`, либо поиск по SVG-иконкам `vkuiIcon--skip_next_24` и т.д.).

2. **Модальное окно текста песни:**
   * Открой `src/injected/preload-vk.js` -> функцию `unifyLyricsModal()`.
   * Контейнер модалки определяется через селекторы поиска `vkitInternalModalBox`, `[class*="MusicLyricsLayout"]`, `[data-testid="audio_lyrics_player"]`.
   * Обязательно проверь дублирование селекторов в `src/injected/vk-style.css` (блок стилей `.vkitInternalModalBox:has(...)`), чтобы модалка позиционировалась как `position: fixed !important; top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important; width: 490px !important;` без скачков размеров.

### 7.3. Правила импортов и паттерны безопасности
1. **`contextIsolation: true` включен везде:**
   * В окнах `mainWindow` и `miniPlayerWindow` запрещен прямой вызов `require('electron')`. Любое взаимодействие с бэкендом должно идти **исключительно** через `window.electronAPI.*`, объявленный в `src/renderer/preload-titlebar.js`.

2. **Изоляция кликов и предотвращение конфликтов (Stop Propagation):**
   * При добавлении кнопок в кастомные панели (текст песни, аннотации, тулбары) всегда вызывай `e.stopPropagation()` и `e.stopImmediatePropagation()`.
   * Избегай классов со словом `close` в пользовательских вложенных элементах модалки (или явно исключай их через `:not(...)` в глобальном capture-обработчике кликов `document.addEventListener('click', ..., true)` в `preload-vk.js`), иначе глобальный скрипт сочтет клик закрытием всего окна.

3. **Совместное использование сессии:**
   * Все окна и вебвью, работающие с VK, обязаны использовать одну и ту же партицию сессии: `partition="persist:vk_music"`. Это гарантирует сохранение куки, сессионных токенов и авторизации пользователя.
