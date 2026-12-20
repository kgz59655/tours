// === НАСТРОЙКИ AIRTABLE ===
const AIRTABLE_API_KEY = 'patrYWW6GjL4GZQSJ.d0944f57565a59411ad83a4dc9c784ab6aff8e59a653b5a0a73bd6560871c613';
const AIRTABLE_BASE_ID = 'appfzUF3pkc6z5GXZ';
const AIRTABLE_TABLE_NAME = 'Objects';

const apiUrl = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${AIRTABLE_TABLE_NAME}`;

// Элементы DOM
const container = document.getElementById('places-container');
const filtersContainer = document.getElementById('filters-container');
const searchInput = document.getElementById('place-search');
const searchClear = document.getElementById('search-clear');
const resultsCount = document.getElementById('results-count');
const themeToggle = document.getElementById('theme-toggle');

let allRecords = [];
let activeFilter = 'all';
let searchQuery = '';

// Русские подписи и поисковые синонимы категорий.
const typeConfig = {
    Museum:      { label: 'Музей',        icon: '▤', aliases: ['музеи', 'музейный', 'экспозиция', 'museum', 'muzey'] },
    Architecture:{ label: 'Архитектура',  icon: '⌂', aliases: ['здание', 'историческое здание', 'архитектурный', 'architecture', 'arhitektura'] },
    Park:        { label: 'Парк',         icon: '❋', aliases: ['парки', 'сквер', 'сад', 'park'] },
    Food:        { label: 'Еда',          icon: '✳', aliases: ['кафе', 'ресторан', 'кухня', 'гастрономия', 'еда', 'food', 'eda'] },
    Hotel:       { label: 'Отель',        icon: '⌑', aliases: ['гостиница', 'гостиницы', 'проживание', 'отдых', 'hotel', 'otel'] },
    Nature:      { label: 'Природа',      icon: '❧', aliases: ['горы', 'горный', 'ущелье', 'озеро', 'водопад', 'природный', 'nature', 'priroda'] },
    Uncategorized: { label: 'Без категории', icon: '◇', aliases: ['другое', 'прочее'] }
};

function setTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    themeToggle.setAttribute('aria-label', isDark ? 'Включить светлую тему' : 'Включить тёмную тему');
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = isDark ? '#211715' : '#f8f0df';
}

function initTheme() {
    let savedTheme = null;
    try { savedTheme = localStorage.getItem('karakol-theme'); } catch (_) { /* Local storage may be unavailable. */ }
    const preferred = savedTheme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    setTheme(preferred);
    themeToggle.addEventListener('click', () => {
        const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        setTheme(nextTheme);
        try { localStorage.setItem('karakol-theme', nextTheme); } catch (_) { /* Theme still changes for this page view. */ }
    });
}

function getType(place) {
    return typeof place.Type === 'string' && place.Type.trim() ? place.Type.trim() : 'Uncategorized';
}

function safeHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const url = new URL(value, window.location.href);
        return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch (_) {
        return '';
    }
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

// Унифицируем регистр, ё/е, пунктуацию и повторяющиеся пробелы.
function normalizeSearchText(value) {
    return String(value ?? '')
        .normalize('NFKC')
        .toLocaleLowerCase('ru-RU')
        .replace(/ё/g, 'е')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

// Возвращает категорию, если запрос содержит точное название категории
// или один из её синонимов. Синонимы больше не добавляются в текст каждой карточки.
function getCategoryIntent(queryWords) {
    if (!queryWords.length) return null;

    const candidates = [];
    const knownTypes = new Set(Object.keys(typeConfig));

    Object.entries(typeConfig).forEach(([type, config]) => {
        const phrases = [type, config.label, ...(config.aliases || [])];
        phrases.forEach((phrase) => {
            const words = tokenizeSearchText(phrase);
            if (words.length) candidates.push({ type, words });
        });
    });

    // Поддерживаем дополнительные типы, которые могут появиться в Airtable.
    allRecords.forEach((place) => {
        const type = getType(place);
        if (!knownTypes.has(type) && type !== 'Uncategorized') {
            const words = tokenizeSearchText(type);
            if (words.length) candidates.push({ type, words });
        }
    });

    // Сначала проверяем самые длинные названия категорий, чтобы, например,
    // совпадение «историческая архитектура» имело приоритет над «архитектура».
    candidates.sort((a, b) => b.words.length - a.words.length);

    for (const candidate of candidates) {
        // Полное название категории может находиться в любой части запроса:
        // «музей Фрунзе» и «Фрунзе музей» одинаково ограничивают категорию.
        for (let start = 0; start <= queryWords.length - candidate.words.length; start += 1) {
            const matches = candidate.words.every((word, index) => queryWords[start + index] === word);
            if (!matches) continue;

            const remainingWords = queryWords.filter((_, index) =>
                index < start || index >= start + candidate.words.length
            );
            return { type: candidate.type, remainingWords };
        }

        // Пока пользователь допечатывает длинное название категории,
        // распознаём безопасный префикс от 4 символов (например, «музе»).
        if (queryWords.length === 1 && candidate.words.length === 1) {
            const typed = queryWords[0];
            const categoryWord = candidate.words[0];
            if (typed.length >= 4 && categoryWord.startsWith(typed)) {
                return { type: candidate.type, remainingWords: [] };
            }
        }
    }

    return null;
}

function tokenizeSearchText(value) {
    const normalized = normalizeSearchText(value);
    return normalized ? normalized.split(' ').filter(Boolean) : [];
}

// Каждое слово запроса должно совпасть с отдельным словом одного поля.
// Разрешаем допечатывание с начала слова, но не произвольное совпадение внутри слова.
function allQueryWordsMatchField(queryWords, fieldValue) {
    if (!queryWords.length) return false;
    const fieldWords = tokenizeSearchText(fieldValue);
    if (!fieldWords.length) return false;

    return queryWords.every((queryWord) => {
        if (queryWord.length < 2) return fieldWords.includes(queryWord);
        return fieldWords.some((fieldWord) => fieldWord.startsWith(queryWord));
    });
}

function phraseMatchesField(queryWords, fieldValue) {
    if (!queryWords.length) return false;
    const phrase = queryWords.join(' ');
    const field = ` ${normalizeSearchText(fieldValue)} `;
    return field.includes(` ${phrase} `);
}

// Считаем релевантность по отдельным полям. Название всегда важнее описания.
// Это не позволяет собрать запрос из случайных слов, разбросанных по разным полям.
function getPlaceSearchScore(place, queryWords) {
    if (!queryWords.length) return 0;

    const name = place.Name || '';
    const description = place.Description || '';

    if (phraseMatchesField(queryWords, name)) return 1200;
    if (allQueryWordsMatchField(queryWords, name)) return 900;
    if (phraseMatchesField(queryWords, description)) return 600;
    if (allQueryWordsMatchField(queryWords, description)) return 350;

    return 0;
}

function getFilteredPlaces() {
    const queryWords = tokenizeSearchText(searchQuery);
    const categoryIntent = getCategoryIntent(queryWords);

    const basePlaces = allRecords.filter((place) => {
        const matchesActiveFilter = activeFilter === 'all' || getType(place) === activeFilter;
        if (!matchesActiveFilter) return false;
        if (categoryIntent && getType(place) !== categoryIntent.type) return false;
        return true;
    });

    // Пустой поиск или запрос только по категории: не меняем исходный порядок.
    if (!queryWords.length || (categoryIntent && !categoryIntent.remainingWords.length)) {
        return basePlaces;
    }

    const textWords = categoryIntent ? categoryIntent.remainingWords : queryWords;
    if (!textWords.length) return basePlaces;

    return basePlaces
        .map((place, index) => ({
            place,
            index,
            score: getPlaceSearchScore(place, textWords)
        }))
        .filter((item) => item.score > 0)
        // Сначала самые точные совпадения по названию, затем по описанию.
        // При одинаковой релевантности сохраняется порядок Airtable.
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map((item) => item.place);
}

function updateSearchControls() {
    const hasQuery = Boolean(searchInput.value.trim());
    searchClear.hidden = !hasQuery;
}

function getPlacesCountLabel(count) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    let noun = 'мест';
    if (mod10 === 1 && mod100 !== 11) noun = 'место';
    else if ([2, 3, 4].includes(mod10) && ![12, 13, 14].includes(mod100)) noun = 'места';
    return `Найдено ${count} ${noun}`;
}

// Создание кнопок фильтров
function renderFilterButtons() {
    filtersContainer.replaceChildren();
    const types = [...new Set(allRecords.map(getType))].sort((a, b) => {
        const aLabel = (typeConfig[a] || { label: a }).label;
        const bLabel = (typeConfig[b] || { label: b }).label;
        return aLabel.localeCompare(bLabel, 'ru');
    });

    const options = [{ key: 'all', label: 'Все места', icon: '✧' }, ...types.map((type) => ({
        key: type,
        label: (typeConfig[type] || { label: type }).label,
        icon: (typeConfig[type] || { icon: '◇' }).icon
    }))];

    options.forEach((option) => {
        const button = createElement('button', `filter-btn${activeFilter === option.key ? ' active' : ''}`);
        button.type = 'button';
        button.dataset.filter = option.key;
        button.setAttribute('aria-pressed', activeFilter === option.key ? 'true' : 'false');
        const icon = createElement('span', 'filter-icon', option.icon);
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon, document.createTextNode(option.label));
        button.addEventListener('click', () => {
            activeFilter = option.key;
            renderFilterButtons();
            renderPlaces();
        });
        filtersContainer.append(button);
    });
}

// Отрисовка одной карточки
function renderPlace(place) {
    const type = getType(place);
    const config = typeConfig[type] || { label: type, icon: '◇' };
    const card = createElement('article', 'place-card');

    const imageWrap = createElement('div', 'card-image');
    const photo = Array.isArray(place.Photo) && place.Photo.length ? place.Photo[0]?.url : '';
    const photoUrl = safeHttpUrl(photo);
    if (photoUrl) {
        const image = document.createElement('img');
        image.src = photoUrl;
        image.alt = place.Name ? `Фото: ${place.Name}` : 'Туристическое место в Караколе';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => {
            image.remove();
            imageWrap.classList.add('no-image');
        }, { once: true });
        imageWrap.append(image);
    } else {
        imageWrap.classList.add('no-image');
    }

    const typeBadge = createElement('span', 'card-type');
    const badgeIcon = createElement('span', 'card-type-icon', config.icon);
    badgeIcon.setAttribute('aria-hidden', 'true');
    typeBadge.append(badgeIcon, document.createTextNode(config.label));
    imageWrap.append(typeBadge);

    const content = createElement('div', 'card-content');
    const title = createElement('h3', 'card-title', place.Name || 'Без названия');
    const description = createElement('p', 'card-description', place.Description || 'Описание пока не добавлено.');
    content.append(title, description);

    const mapUrl = safeHttpUrl(place.Maps_Link);
    if (mapUrl) {
        const link = createElement('a', 'route-link');
        link.href = mapUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.append(document.createTextNode('Построить маршрут '));
        const arrow = createElement('span', '', '↗');
        arrow.setAttribute('aria-hidden', 'true');
        link.append(arrow);
        content.append(link);
    }

    card.append(imageWrap, content);
    return card;
}

// Отрисовка каталога с учётом поиска и категории
function renderPlaces() {
    const places = getFilteredPlaces();
    container.replaceChildren();
    container.setAttribute('aria-busy', 'false');
    resultsCount.textContent = getPlacesCountLabel(places.length);
    updateSearchControls();

    if (!places.length) {
        const state = createElement('div', 'state-panel');
        const hasSearch = Boolean(normalizeSearchText(searchQuery));
        const heading = createElement('strong', '', allRecords.length ? 'Ничего не найдено' : 'Пока нет туристических объектов');
        const message = createElement('p', '', allRecords.length
            ? (hasSearch ? 'По этому запросу мест не найдено. Попробуйте другое слово или очистите поиск.' : 'В этой категории пока нет объектов. Выберите другую категорию.')
            : 'Когда данные появятся в Airtable, они отобразятся здесь автоматически.');
        state.append(heading, message);
        if (allRecords.length && (activeFilter !== 'all' || searchQuery)) {
            const reset = createElement('button', 'state-action', 'Сбросить поиск и фильтры');
            reset.type = 'button';
            reset.addEventListener('click', resetSearchAndFilters);
            state.append(reset);
        }
        container.append(state);
        return;
    }

    const fragment = document.createDocumentFragment();
    places.forEach((place) => fragment.append(renderPlace(place)));
    container.append(fragment);
}

function resetSearchAndFilters() {
    activeFilter = 'all';
    searchQuery = '';
    searchInput.value = '';
    renderFilterButtons();
    renderPlaces();
}

function clearSearch() {
    searchInput.value = '';
    searchQuery = '';
    renderPlaces();
    searchInput.focus();
}

// Загрузка данных Airtable — настройки и способ подключения сохранены из исходного файла.
async function fetchAirtableData() {
    container.setAttribute('aria-busy', 'true');
    try {
        const response = await fetch(apiUrl, {
            headers: { 'Authorization': `Bearer ${AIRTABLE_API_KEY}` }
        });
        if (!response.ok) throw new Error(`HTTP error ${response.status}`);
        const data = await response.json();

        allRecords = data.records.map(record => {
            const fields = record.fields;
            if (fields.Type) {
                fields.Type = fields.Type.trim();
            } else {
                fields.Type = null;
            }
            return { id: record.id, ...fields };
        });

        console.log('Данные из Airtable:', allRecords);
        renderFilterButtons();
        renderPlaces();
    } catch (error) {
        console.error('Ошибка загрузки:', error);
        container.setAttribute('aria-busy', 'false');
        container.replaceChildren();
        resultsCount.textContent = 'Каталог временно недоступен';
        const state = createElement('div', 'state-panel error-state');
        state.append(
            createElement('strong', '', 'Не удалось загрузить места'),
            createElement('p', '', 'Проверьте подключение к Airtable и попробуйте ещё раз.')
        );
        const retry = createElement('button', 'state-action', 'Повторить загрузку');
        retry.type = 'button';
        retry.addEventListener('click', fetchAirtableData);
        state.append(retry);
        container.append(state);
        filtersContainer.replaceChildren();
    }
}

searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    renderPlaces();
});
searchClear.addEventListener('click', clearSearch);
searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
        event.preventDefault();
        clearSearch();
    }
});
document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
    }
});

initTheme();
document.addEventListener('DOMContentLoaded', fetchAirtableData);
