// Plane themes shared by the flight animation (plane.js) and the popup theme picker.
// Classic script: exposes globalThis.PLANE_THEMES and globalThis.findPlaneTheme.
// The id list must match PLANE_THEME_IDS in extension/lib/plane-themes.js.
// svg(prefix) must prefix every element id, so several copies can share one page.
(() => {
const STARS = 'radial-gradient(1.2px 1.2px at 12% 22%, #fff, transparent), radial-gradient(1px 1px at 33% 70%, #fff, transparent), '
  + 'radial-gradient(1.4px 1.4px at 58% 18%, #fff, transparent), radial-gradient(1px 1px at 72% 82%, #fff, transparent), '
  + 'radial-gradient(1.2px 1.2px at 88% 35%, #fff, transparent), radial-gradient(1px 1px at 5% 85%, #fff, transparent)';

// Backgrounds for demo mode and popup thumbnails only; the page overlay stays transparent.
const SKIES = {
  paper: 'linear-gradient(180deg, #9cc4f2 0%, #d6e8fb 55%, #f3f8fe 100%)',
  space: `${STARS}, radial-gradient(circle at 85% 120%, #6b4bb8 0, transparent 45%), `
    + 'linear-gradient(180deg, #120d2e 0%, #2a1f5c 70%, #3b2a75 100%)',
  day: 'radial-gradient(ellipse 70px 18px at 18% 28%, rgba(255,255,255,.9), transparent 70%), '
    + 'radial-gradient(ellipse 90px 22px at 70% 78%, rgba(255,255,255,.85), transparent 70%), '
    + 'linear-gradient(180deg, #86c1f0 0%, #c9e4fa 60%, #fdf0d6 100%)',
  dawn: 'radial-gradient(circle at 80% 95%, rgba(255,214,150,.9) 0, transparent 35%), '
    + 'linear-gradient(180deg, #c9dff4 0%, #f3dfd3 55%, #f7c8a8 100%)',
  notebook: 'linear-gradient(90deg, transparent 40px, #ef9a9a 40px, #ef9a9a 41.5px, transparent 41.5px), '
    + 'linear-gradient(#d4e2f4 1px, transparent 1px) 0 0 / 18px 18px, '
    + 'linear-gradient(90deg, #d4e2f4 1px, transparent 1px) 0 0 / 18px 18px, #fbfaf3',
  pixel: 'linear-gradient(180deg, #6cb2ff 0 84%, #58b94b 84% 88%, #9a6534 88% 100%)',
  ufo: `${STARS}, radial-gradient(ellipse at 50% 135%, #1f7a62 0%, transparent 60%), `
    + 'linear-gradient(180deg, #0a0f24 0%, #1b1a42 60%, #22384a 100%)',
  meadow: 'radial-gradient(circle at 92% 12%, #fff6b8 0, rgba(255,246,184,0) 22%), '
    + 'linear-gradient(180deg, #b9e2ff 0%, #e6f6ff 62%, #cfeaa6 86%, #a9d67a 100%)',
  xmas: 'radial-gradient(circle at 12% 18%, rgba(255,255,230,.35) 0, transparent 12%), '
    + 'linear-gradient(180deg, #132a4a 0%, #234372 65%, #3a5f91 100%)',
};

const PIXEL_MAP = [
  '                              ',
  ' kk                           ',
  ' krk                          ',
  ' krrk          kkkk           ',
  ' krrrk        kbbbbk          ',
  ' kwwwwkkkkkkkkkbbbbkkkkkkk    ',
  ' kwwwwwwwwwwwwwwwwwwwwwwwwkk  ',
  ' kwwwwwwwwwwwwwwwwwwwwwwwwwwkg',
  ' kkrrrrrrrrrrrrrrrrrrrrrrrrrkg',
  '  kkwwwwwwwwwwwwwwwwwwwwwwwkkg',
  '    kkkkkkkkkwwwwwwwwkkkkkk  g',
  '           krrrrrrrrrrk       ',
  '          krrrrrrrrrrk        ',
  '         kkkkkkkkkkkk         ',
];
const PIXEL_COLORS = { k: '#1b1b1b', w: '#f4f4f4', r: '#e04848', b: '#7fd4ff', g: '#555' };

function pixelSvg() {
  let cells = '';
  PIXEL_MAP.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === ' ') return;
    cells += `<rect x="${x * 4}" y="${y * 4 + 2}" width="4" height="4" fill="${PIXEL_COLORS[ch]}"${ch === 'g' ? ' class="pxprop"' : ''}/>`;
  }));
  return `<svg viewBox="0 0 120 60" shape-rendering="crispEdges">${cells}</svg>`;
}

const THEMES = [
  {
    id: 'paper',
    sky: SKIES.paper, size: [100, 50], tail: [8.4, 33.6], speed: 1, wave: 16,
    rope: { sag: 4, strokes: [{ color: 'rgba(255, 255, 255, .55)', width: 2.5 }, { color: 'rgba(43, 74, 122, .6)', width: 1 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <linearGradient id="${p}near" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e8eef8"/></linearGradient>
        <linearGradient id="${p}far" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c9d6ea"/><stop offset="1" stop-color="#e4ebf6"/></linearGradient>
        <linearGradient id="${p}keel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fb3d4"/><stop offset="1" stop-color="#7f97c0"/></linearGradient>
      </defs>
      <polygon fill="url(#${p}far)" points="118,26 8,4 48,29"/>
      <polygon fill="url(#${p}keel)" points="118,26 48,29 40,50"/>
      <polygon fill="url(#${p}near)" points="118,26 2,36 48,29"/>
      <g fill="none" stroke="#2b4a7a" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">
        <polyline points="48,29 8,4 118,26 2,36 48,29 40,50 118,26"/>
        <line x1="48" y1="29" x2="118" y2="26" stroke-opacity=".45"/>
      </g>
    </svg>`,
  },
  {
    id: 'rocket',
    sky: SKIES.space, size: [112, 56], tail: [22, 30], speed: 1.35, wobble: .012, smoke: true,
    rope: { sag: 3, strokes: [{ color: 'rgba(200,190,255,.3)', width: 3 }, { color: 'rgba(235,230,255,.9)', width: 1 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <linearGradient id="${p}body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#e6e9f0"/><stop offset="1" stop-color="#9ea7ba"/></linearGradient>
        <linearGradient id="${p}red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7b6b"/><stop offset="1" stop-color="#c42e2e"/></linearGradient>
        <linearGradient id="${p}fl" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#fff4b0"/><stop offset=".35" stop-color="#ffb020"/><stop offset="1" stop-color="#ff4d1f" stop-opacity="0"/></linearGradient>
      </defs>
      <g class="flame"><path d="M24 23 C14 24 4 27 -4 30 C4 33 14 36 24 37Z" fill="url(#${p}fl)"/><path d="M24 26 C18 27 13 29 10 30 C13 31 18 33 24 34Z" fill="#fff8d0"/></g>
      <path d="M32 22 L46 22 L38 7 Q36 5 33 6 L28 9Z" fill="url(#${p}red)"/>
      <path d="M32 38 L46 38 L38 53 Q36 55 33 54 L28 51Z" fill="url(#${p}red)"/>
      <path d="M20 25 L27 24 L27 36 L20 35Z" fill="#5b6372"/>
      <path d="M26 22 L90 22 C103 22 113 26 118 30 C113 34 103 38 90 38 L26 38Z" fill="url(#${p}body)" stroke="#7d8597" stroke-width=".6"/>
      <path d="M95 22.4 C106 23.4 114 26.6 118 30 C114 33.4 106 36.6 95 37.6 Q98 30 95 22.4Z" fill="url(#${p}red)"/>
      <rect x="40" y="22" width="3" height="16" fill="#c42e2e" opacity=".85"/>
      <rect x="30" y="29" width="16" height="2" fill="#a82525"/>
      <circle cx="76" cy="30" r="5.5" fill="#24406e" stroke="#cfd4de" stroke-width="2"/><circle cx="74.3" cy="28.3" r="1.6" fill="#9cc4f2"/>
      <path d="M30 24 H88" stroke="#fff" stroke-width="1.2" opacity=".8"/>
    </svg>`,
  },
  {
    id: 'biplane',
    sky: SKIES.day, size: [108, 54], tail: [6, 29], speed: 1, wobble: .03,
    rope: { sag: 6, strokes: [{ color: 'rgba(255,255,255,.6)', width: 2.5 }, { color: 'rgba(90,60,30,.8)', width: 1.1 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <linearGradient id="${p}fus" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7a66"/><stop offset=".5" stop-color="#e2412f"/><stop offset="1" stop-color="#a8261a"/></linearGradient>
        <linearGradient id="${p}wing" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe27a"/><stop offset="1" stop-color="#e5b22a"/></linearGradient>
      </defs>
      <rect x="50" y="35" width="36" height="5" rx="2.5" fill="url(#${p}wing)" stroke="#9c7314" stroke-width=".6"/>
      <path d="M64 34 L60 46 M72 34 L64 46" stroke="#3a3a3a" stroke-width="1.6" stroke-linecap="round"/>
      <circle cx="62" cy="47" r="4.6" fill="#2a2a2a"/><circle cx="62" cy="47" r="1.7" fill="#bdbdbd"/>
      <path d="M8 25 L5 9 Q5 6 8 7 L24 23 Z" fill="#c22f22" stroke="#7d1a12" stroke-width=".6"/>
      <path d="M5 25 C22 22 60 20.5 90 21.5 C99 22 104 25 105 28.5 C104 32 99 35 90 35.5 C60 36.5 22 34 5 30.5 Z" fill="url(#${p}fus)" stroke="#7d1a12" stroke-width=".7"/>
      <path d="M3 28 Q14 25 27 28 Q14 31 3 29Z" fill="#ffd34d" stroke="#9c7314" stroke-width=".5"/>
      <path d="M30 23.6 L36 23.3 L36 34.2 L30 33.7Z" fill="#fff" opacity=".9"/>
      <path d="M8 24 C30 22 70 21.5 96 23" stroke="#fff" stroke-width=".8" opacity=".5" fill="none"/>
      <path d="M63 21 Q56 19.5 50 23 Q57 21.6 63 22.6Z" fill="#fff"/>
      <circle cx="66" cy="18.5" r="3.4" fill="#7a4a2c"/>
      <path d="M62.6 17.6 h7" stroke="#2b2b2b" stroke-width="1.5"/>
      <path d="M70 21.5 L73 15.5 L75 15.5 L75 21.5Z" fill="#cfeaff" stroke="#5b7a91" stroke-width=".6" opacity=".9"/>
      <rect x="46" y="9" width="40" height="5" rx="2.5" fill="url(#${p}wing)" stroke="#9c7314" stroke-width=".6"/>
      <path d="M56 14 L58 35 M78 14 L80 35" stroke="#5a3d1f" stroke-width="1.4"/>
      <path d="M56 14 L80 35 M78 14 L58 35" stroke="#5a3d1f" stroke-width=".4" opacity=".7"/>
      <path d="M97 22.5 C103 23.5 108 26 108 28.5 C108 31 103 33.5 97 34.5Z" fill="#3b3f46"/>
      <g class="spin"><ellipse cx="110.5" cy="28.5" rx="1.8" ry="16" fill="#2f2f2f" opacity=".55"/></g>
      <circle cx="109.5" cy="28.5" r="2.2" fill="#d0d0d0"/>
    </svg>`,
  },
  {
    id: 'airship',
    sky: SKIES.dawn, size: [136, 68], tail: [8, 25], speed: .6, wobble: .006, wave: 8, ropeGap: 50,
    rope: { sag: 9, strokes: [{ color: 'rgba(255,255,255,.5)', width: 2.5 }, { color: 'rgba(60,70,90,.75)', width: 1 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <linearGradient id="${p}env" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#dfe4ec"/><stop offset="1" stop-color="#8e99ab"/></linearGradient>
        <linearGradient id="${p}fin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8574a"/><stop offset="1" stop-color="#9e2a22"/></linearGradient>
        <clipPath id="${p}clip"><ellipse cx="68" cy="25" rx="48" ry="17"/></clipPath>
      </defs>
      <path d="M28 18 L10 5 Q6 4 7 8 L14 22Z" fill="url(#${p}fin)"/>
      <path d="M28 32 L10 45 Q6 46 7 42 L14 28Z" fill="url(#${p}fin)"/>
      <path d="M56 40 L60 46 M80 40 L76 46 M68 42 V46" stroke="#6b7380" stroke-width=".7"/>
      <path d="M57 45 L81 45 Q82.5 45 81.5 47 L77 52 Q76 53 74 53 L63 53 Q61 53 60 52 L55.5 47 Q54.5 45 57 45Z" fill="#46505f"/>
      <rect x="61" y="47" width="3" height="2.5" fill="#ffd66b"/><rect x="66" y="47" width="3" height="2.5" fill="#ffd66b"/><rect x="71" y="47" width="3" height="2.5" fill="#ffd66b"/>
      <g class="spin"><ellipse cx="53.5" cy="49" rx="1" ry="4.5" fill="#333" opacity=".6"/></g>
      <ellipse cx="68" cy="25" rx="48" ry="17" fill="url(#${p}env)" stroke="#6f7b8e" stroke-width=".6"/>
      <g clip-path="url(#${p}clip)">
        <rect x="56" y="5" width="9" height="40" fill="#d94a3d" opacity=".9"/>
        <g fill="none" stroke="#8d98ab" stroke-width=".5" opacity=".8"><path d="M20 17 Q68 4 116 17"/><path d="M20 33 Q68 46 116 33"/><path d="M40 8 Q36 25 40 42"/><path d="M90 8 Q94 25 90 42"/></g>
      </g>
      <path d="M26 23 L6 23.5 Q3 25 6 26.5 L26 27Z" fill="#b8352b"/>
      <ellipse cx="114.5" cy="25" rx="2.2" ry="4" fill="#c9ced8"/>
      <ellipse cx="76" cy="15" rx="28" ry="3.6" fill="#fff" opacity=".6"/>
    </svg>`,
  },
  {
    id: 'notebook',
    sky: SKIES.notebook, size: [100, 50], tail: [7, 31], speed: .95, wobble: .06, wave: 16,
    rope: { sag: 6, strokes: [{ color: 'rgba(70,70,70,.7)', width: 1.1, dash: [4, 3] }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <pattern id="${p}grid" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-9)">
          <rect width="5" height="5" fill="#fffef8"/><path d="M0 4.6H5M4.6 0V5" stroke="#a9c6ea" stroke-width=".45"/>
        </pattern>
      </defs>
      <polygon fill="url(#${p}grid)" points="118,26 8,4 48,29"/>
      <polygon fill="#2b3a55" opacity=".13" points="118,26 8,4 48,29"/>
      <polygon fill="url(#${p}grid)" points="118,26 48,29 40,50"/>
      <polygon fill="#2b3a55" opacity=".25" points="118,26 48,29 40,50"/>
      <polygon fill="url(#${p}grid)" points="118,26 2,36 48,29"/>
      <line x1="16" y1="34.6" x2="50" y2="29" stroke="#e86a6a" stroke-width=".9"/>
      <path d="M62 30 q3 -2 5 0 t5 0" stroke="#1c4c9a" stroke-width=".7" fill="none" opacity=".7"/>
      <g fill="none" stroke="#3d4a5c" stroke-width="1" stroke-linejoin="round" stroke-linecap="round">
        <polyline points="48,29 8,4 118,26 2,36 48,29 40,50 118,26"/>
        <line x1="48" y1="29" x2="118" y2="26" stroke-opacity=".45"/>
      </g>
    </svg>`,
  },
  {
    id: 'pixel',
    sky: SKIES.pixel, size: [120, 60], tail: [6, 36], speed: 1, pixel: true, wave: 14,
    rope: { straight: true, strokes: [{ color: '#1b1b1b', width: 2 }] },
    svg: () => pixelSvg(),
  },
  {
    id: 'ufo',
    sky: SKIES.ufo, size: [104, 52], tail: [16, 31], speed: .85, rotate: .2, wobble: .05, bob: 6,
    rope: { sag: 2, strokes: [{ color: 'rgba(125,255,181,.95)', width: 1.3, glow: '#6dffab' }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <radialGradient id="${p}dome" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#e9fff6" stop-opacity=".9"/><stop offset=".55" stop-color="#8fe3c4" stop-opacity=".55"/><stop offset="1" stop-color="#2f8f78" stop-opacity=".8"/></radialGradient>
        <linearGradient id="${p}disk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6fa"/><stop offset=".5" stop-color="#b9c1cf"/><stop offset="1" stop-color="#5d6778"/></linearGradient>
        <radialGradient id="${p}glow"><stop offset="0" stop-color="#7dffb5" stop-opacity=".75"/><stop offset="1" stop-color="#7dffb5" stop-opacity="0"/></radialGradient>
      </defs>
      <ellipse cx="60" cy="44" rx="30" ry="9" fill="url(#${p}glow)"/>
      <ellipse cx="60" cy="20" rx="4.2" ry="5.2" fill="#6fd36a"/>
      <ellipse cx="58.3" cy="19" rx="1.3" ry="1.9" fill="#111"/><ellipse cx="61.7" cy="19" rx="1.3" ry="1.9" fill="#111"/>
      <path d="M42 27 Q44 8 60 8 Q76 8 78 27Z" fill="url(#${p}dome)" stroke="#2f8f78" stroke-width=".6"/>
      <ellipse cx="54" cy="14" rx="5" ry="2.2" fill="#fff" opacity=".6" transform="rotate(-20 54 14)"/>
      <ellipse cx="60" cy="30" rx="44" ry="9" fill="url(#${p}disk)" stroke="#4b5363" stroke-width=".6"/>
      <ellipse cx="60" cy="27.6" rx="40" ry="2.6" fill="#fff" opacity=".4"/>
      <ellipse cx="60" cy="36.5" rx="18" ry="3.6" fill="#4b5363"/>
      <g>
        <circle class="blink" cx="26" cy="31.5" r="1.8" fill="#ffe066"/>
        <circle class="blink" style="animation-delay:-.3s" cx="38" cy="33.5" r="1.8" fill="#7dffb5"/>
        <circle class="blink" style="animation-delay:-.6s" cx="50" cy="34.5" r="1.8" fill="#ffe066"/>
        <circle class="blink" style="animation-delay:-.9s" cx="62" cy="34.8" r="1.8" fill="#7dffb5"/>
        <circle class="blink" style="animation-delay:-.2s" cx="74" cy="34.2" r="1.8" fill="#ffe066"/>
        <circle class="blink" style="animation-delay:-.5s" cx="86" cy="32.8" r="1.8" fill="#7dffb5"/>
        <circle class="blink" style="animation-delay:-.8s" cx="96" cy="31" r="1.8" fill="#ffe066"/>
      </g>
    </svg>`,
  },
  {
    id: 'bee',
    sky: SKIES.meadow, size: [92, 46], tail: [8, 32], speed: .85, rotate: .45, wobble: .06, wave: 16, waveLen: 70, ropeGap: 30,
    rope: { sag: 10, strokes: [{ color: 'rgba(255,255,255,.7)', width: 2 }, { color: 'rgba(120,80,0,.65)', width: .9 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <radialGradient id="${p}body" cx=".45" cy=".35" r=".75"><stop offset="0" stop-color="#ffe680"/><stop offset=".6" stop-color="#f5b800"/><stop offset="1" stop-color="#c98a00"/></radialGradient>
        <clipPath id="${p}bc"><ellipse cx="50" cy="32" rx="30" ry="15"/></clipPath>
      </defs>
      <g class="flap" style="animation-delay:-.035s"><ellipse cx="52" cy="10" rx="9" ry="15" transform="rotate(-28 52 10)" fill="#e8f6ff" opacity=".65" stroke="#9cc8e6" stroke-width=".6"/></g>
      <path d="M21 30.5 L6 32 L21 34.5Z" fill="#2a1f05"/>
      <path d="M44 45 L41 53 M56 46 L56 54 M66 44 L69 52" stroke="#2a1f05" stroke-width="1.6" stroke-linecap="round"/>
      <ellipse cx="50" cy="32" rx="30" ry="15" fill="url(#${p}body)"/>
      <g clip-path="url(#${p}bc)" fill="#2a1f05"><rect x="28" y="10" width="7" height="45"/><rect x="42" y="10" width="7" height="45"/><rect x="56" y="10" width="7" height="45"/></g>
      <ellipse cx="50" cy="32" rx="30" ry="15" fill="none" stroke="#3a2a00" stroke-width=".8"/>
      <ellipse cx="46" cy="24" rx="16" ry="4" fill="#fff" opacity=".35"/>
      <path d="M86 20 Q90 9 97 7 M81 19 Q82 9 88 5" stroke="#2a1f05" fill="none" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="97.5" cy="7" r="1.9" fill="#2a1f05"/><circle cx="88.5" cy="5" r="1.9" fill="#2a1f05"/>
      <circle cx="84" cy="30" r="11" fill="#2a1f05"/>
      <circle cx="88" cy="27" r="3.8" fill="#fff"/><circle cx="89.2" cy="27" r="2" fill="#111"/><circle cx="89.8" cy="26.2" r=".7" fill="#fff"/>
      <path d="M86 34.5 Q89 37 92 34" stroke="#ffd34d" stroke-width="1" fill="none" stroke-linecap="round"/>
      <g class="flap"><ellipse cx="62" cy="11" rx="10" ry="16" transform="rotate(-14 62 11)" fill="#f4fbff" opacity=".8" stroke="#9cc8e6" stroke-width=".6"/></g>
    </svg>`,
  },
  {
    id: 'xmas',
    sky: SKIES.xmas, size: [100, 50], tail: [6, 34], speed: .9, wobble: .035, snow: true, lights: true,
    rope: { sag: 6, strokes: [{ color: 'rgba(255,255,255,.3)', width: 2.5 }, { color: '#d4af37', width: 1 }] },
    svg: (p) => `<svg viewBox="0 0 120 60">
      <defs>
        <pattern id="${p}cane" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="8" height="8" fill="#e53935"/><rect width="3" height="8" fill="#fff"/>
        </pattern>
        <linearGradient id="${p}far" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8e1b1b"/><stop offset="1" stop-color="#b52626"/></linearGradient>
      </defs>
      <polygon fill="url(#${p}far)" points="118,26 8,4 48,29"/>
      <polygon fill="#1f6b33" points="118,26 48,29 40,50"/>
      <polygon fill="url(#${p}cane)" points="118,26 2,36 48,29"/>
      <g fill="none" stroke="#d4af37" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">
        <polyline points="48,29 8,4 118,26 2,36 48,29 40,50 118,26"/>
      </g>
      <path d="M4 5 Q10 -4 20 2 L14 9 Z" fill="#e53935"/>
      <path d="M3 6 L15 9" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
      <circle cx="21" cy="1.5" r="2.6" fill="#fff"/>
      <circle cx="40" cy="50" r="2.4" fill="#d4af37"/>
    </svg>`,
  },
];

const THEMES_BY_ID = new Map(THEMES.map((theme) => [theme.id, theme]));
globalThis.PLANE_THEMES = THEMES;
globalThis.findPlaneTheme = (id) => THEMES_BY_ID.get(id) || THEMES_BY_ID.get('paper');

// Two at-start passes plus a slow remote load must finish within the overlay's 60 s safety timer
// (extension/background.js), so slow themes speed up on very wide screens.
const MAXIMUM_SECONDS_PER_PASS = 24;
globalThis.getPlaneFlightSpeed = (theme, viewportWidth, distancePerPass) => {
  const baseSpeed = Math.min(420, Math.max(260, viewportWidth / 5));
  return Math.max(baseSpeed * (theme.speed || 1), distancePerPass / MAXIMUM_SECONDS_PER_PASS);
};
})();
