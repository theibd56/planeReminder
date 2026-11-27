export const PLANE_THEME_IDS = ['paper', 'rocket', 'biplane', 'airship', 'notebook', 'pixel', 'ufo', 'bee', 'xmas'];
export const DEFAULT_PLANE_THEME = 'paper';
export const RANDOM_PLANE_THEME = 'random';

const PLANE_THEME_STORAGE_KEY = 'planeTheme';

/**
 * @param {unknown} value Stored or requested theme setting.
 * @returns {string} A known theme id, 'random', or the default theme.
 */
export function normalizePlaneThemeSetting(value) {
  if (value === RANDOM_PLANE_THEME || PLANE_THEME_IDS.includes(value)) return value;
  return DEFAULT_PLANE_THEME;
}

/**
 * @param {string} setting Theme setting, possibly 'random'.
 * @param {() => number} [random=Math.random] Source of randomness in [0, 1).
 * @returns {string} A concrete theme id.
 */
export function resolvePlaneTheme(setting, random = Math.random) {
  if (setting !== RANDOM_PLANE_THEME) return normalizePlaneThemeSetting(setting);
  const index = Math.min(PLANE_THEME_IDS.length - 1, Math.floor(random() * PLANE_THEME_IDS.length));
  return PLANE_THEME_IDS[index];
}

/** @returns {Promise<string>} Saved theme setting. */
export async function getPlaneThemeSetting() {
  const { [PLANE_THEME_STORAGE_KEY]: savedSetting } = await chrome.storage.sync.get(PLANE_THEME_STORAGE_KEY);
  return normalizePlaneThemeSetting(savedSetting);
}

/** @param {string} value Theme id or 'random'. @returns {Promise<void>} */
export async function savePlaneThemeSetting(value) {
  if (normalizePlaneThemeSetting(value) !== value) return;
  await chrome.storage.sync.set({ [PLANE_THEME_STORAGE_KEY]: value });
}
