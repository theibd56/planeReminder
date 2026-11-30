import '../overlay/themes.js';
import { PLANE_THEME_IDS, RANDOM_PLANE_THEME, normalizePlaneThemeSetting } from '../lib/plane-themes.js';

const THEME_PICKER_OPTIONS = [...PLANE_THEME_IDS, RANDOM_PLANE_THEME];

/** @param {string} themeId Theme id or 'random'. @returns {string} Translation key of its name. */
const getThemeNameKey = (themeId) => `theme${themeId[0].toUpperCase()}${themeId.slice(1)}`;

/**
 * Render the plane theme choice as a radio group of thumbnails.
 * @param {Document} document Popup document with a #theme-picker container.
 * @param {{ getSetting: () => Promise<string>, saveSetting: (value: string) => Promise<void>,
 *   getTranslate: () => (key: string) => string }} dependencies Storage and translation access.
 * @returns {{ render: () => Promise<void> }} Picker controls.
 */
export function mountThemePicker(document, { getSetting, saveSetting, getTranslate }) {
  const picker = document.getElementById('theme-picker');
  let selectedSetting = null;

  // Radio group pattern: only the checked tile is a Tab stop; arrow keys move and select.
  const markSelectedTile = () => {
    for (const tile of picker.children) {
      const isSelected = tile.dataset.theme === selectedSetting;
      tile.setAttribute('aria-checked', String(isSelected));
      tile.tabIndex = isSelected ? 0 : -1;
    }
  };

  /** @param {string} themeId Theme id or 'random'. @returns {Promise<void>} */
  const selectTheme = async (themeId) => {
    selectedSetting = themeId;
    markSelectedTile();
    await saveSetting(themeId);
  };

  picker.addEventListener('keydown', async (event) => {
    const tiles = [...picker.children];
    const index = tiles.indexOf(event.target);
    if (index < 0) return;
    let nextIndex;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowUp': nextIndex = (index + tiles.length - 1) % tiles.length; break;
      case 'ArrowRight': case 'ArrowDown': nextIndex = (index + 1) % tiles.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = tiles.length - 1; break;
      default: return;
    }
    event.preventDefault();
    tiles[nextIndex].focus();
    await selectTheme(tiles[nextIndex].dataset.theme);
  });

  /** @param {string} themeId Theme id or 'random'. @returns {HTMLElement} Thumbnail. */
  function createThumbnail(themeId) {
    const thumbnail = document.createElement('span');
    thumbnail.setAttribute('aria-hidden', 'true');
    if (themeId === RANDOM_PLANE_THEME) {
      thumbnail.className = 'theme-picker__thumb theme-picker__thumb--random';
      thumbnail.textContent = '?';
      return thumbnail;
    }
    const theme = globalThis.findPlaneTheme(themeId);
    thumbnail.className = 'theme-picker__thumb';
    thumbnail.style.background = theme.sky;
    // Static markup from themes.js; the prefix keeps gradient ids unique among the thumbnails.
    thumbnail.innerHTML = theme.svg(`thumb-${themeId}-`);
    return thumbnail;
  }

  /** @param {string} themeId Theme id or 'random'. @param {Function} translate Translator. @returns {HTMLElement} Tile. */
  function createTile(themeId, translate) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.setAttribute('role', 'radio');
    tile.className = 'theme-picker__tile';
    tile.dataset.theme = themeId;
    const name = document.createElement('span');
    name.className = 'theme-picker__name';
    name.textContent = translate(getThemeNameKey(themeId));
    tile.append(createThumbnail(themeId), name);
    tile.addEventListener('click', () => selectTheme(themeId));
    return tile;
  }

  return {
    async render() {
      if (selectedSetting === null) selectedSetting = normalizePlaneThemeSetting(await getSetting());
      const translate = getTranslate();
      picker.replaceChildren(...THEME_PICKER_OPTIONS.map((themeId) => createTile(themeId, translate)));
      markSelectedTile();
    },
  };
}
