const { ipcRenderer } = require('electron');

// 0. Disable Geolocation immediately (prevents Windows Location Service from running)
try {
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition = function (success, error) {
      if (typeof error === 'function') {
        error({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1 });
      }
    };
    navigator.geolocation.watchPosition = function (success, error) {
      if (typeof error === 'function') {
        error({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1 });
      }
      return 0;
    };
    navigator.geolocation.clearWatch = function () { };
  }
} catch (e) { }

let savedPreloadVol = 0.8;
try {
  const stored = localStorage.getItem('ap_vol') || localStorage.getItem('audio_vol');
  if (stored) {
    const num = Number(stored);
    if (num > 1) savedPreloadVol = Math.max(0, Math.min(1, num / 100));
    else if (num >= 0) savedPreloadVol = num;
  }
} catch (e) { }

// Track state cache
let currentTrack = {
  fullId: '',
  title: '',
  artist: '',
  album: '',
  coverUrl: '',
  duration: 0,
  currentTime: 0,
  isPlaying: false,
  isAdded: false,
  isShuffle: false,
  isRepeat: false,
  repeatMode: 'none',
  volume: savedPreloadVol
};

let lastRepeatToggleTime = 0;

// Helper: scroll the VK Mix mood carousel
function scrollVkMixCarousel(scrollHost, direction = 1) {
  if (!scrollHost) return;
  const inEl = scrollHost.querySelector('.vkuiHorizontalScroll__in, [class*="HorizontalScroll__in"]') || scrollHost;
  const step = 180 * direction;
  inEl.scrollLeft += step;
  try { inEl.scrollBy({ left: step, behavior: 'smooth' }); } catch (e) { }
  scrollHost.scrollLeft += step;
  for (const el of scrollHost.querySelectorAll('*')) {
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft += step;
      try { el.scrollBy({ left: step, behavior: 'smooth' }); } catch (e) { }
    }
  }
}

// Helpers for category options glow
function applyOptionGlow(el) {
  if (!el) return;
  el.setAttribute('data-vk-selected', 'true');
  el.style.setProperty('color', '#5bb3ff', 'important');
  el.style.setProperty('background', 'rgba(82, 169, 255, 0.22)', 'important');
  el.style.setProperty('background-color', 'rgba(82, 169, 255, 0.22)', 'important');
  el.style.setProperty('border', '1.5px solid rgba(91, 179, 255, 0.75)', 'important');
  el.style.setProperty('box-shadow', 'inset 0 1px 1.5px rgba(255, 255, 255, 0.4), inset 0 0 10px rgba(91, 179, 255, 0.35), 0 0 14px rgba(91, 179, 255, 0.55), 0 0 26px rgba(91, 179, 255, 0.25)', 'important');
  el.style.setProperty('text-shadow', '0 0 8px rgba(91, 179, 255, 0.65)', 'important');
  el.style.setProperty('font-weight', '600', 'important');
  for (const ch of el.querySelectorAll('*')) {
    ch.style.setProperty('color', '#5bb3ff', 'important');
    ch.style.setProperty('fill', '#5bb3ff', 'important');
    ch.style.setProperty('text-shadow', '0 0 8px rgba(91, 179, 255, 0.65)', 'important');
  }
}

function removeOptionGlow(el) {
  if (!el) return;
  el.removeAttribute('data-vk-selected');
  el.style.removeProperty('color');
  el.style.removeProperty('background');
  el.style.removeProperty('background-color');
  el.style.removeProperty('border');
  el.style.removeProperty('box-shadow');
  el.style.removeProperty('text-shadow');
  el.style.removeProperty('font-weight');
  for (const ch of el.querySelectorAll('*')) {
    ch.style.removeProperty('color');
    ch.style.removeProperty('fill');
    ch.style.removeProperty('text-shadow');
  }
}

// Helper: categorize and identify options in VK Mix modal
function getMixOptionInfo(el) {
  if (!el) return null;
  const rawText = (el.textContent || '').trim().toLowerCase();
  const clean = rawText.replace(/[^a-zа-яё0-9]/gi, '');
  if (!clean) return null;

  // 1. Familiarity ("Узнаваемость") - strictly one choice
  if (clean.includes('незнаком')) {
    return { category: 'familiarity', key: 'unknown' };
  }
  if (clean.includes('знаком')) {
    return { category: 'familiarity', key: 'known' };
  }
  if (clean.includes('новинк')) {
    return { category: 'familiarity', key: 'new' };
  }

  // 2. Language ("Язык") - strictly one choice
  if (clean.includes('русск')) {
    return { category: 'language', key: 'ru' };
  }
  if (clean.includes('иностран')) {
    return { category: 'language', key: 'foreign' };
  }
  if (clean.includes('безслов') || rawText.includes('без слов')) {
    return { category: 'language', key: 'instrumental' };
  }

  // 3. Mood ("Настроение") - strictly one choice
  if (
    el.closest('.vkuiHorizontalScroll, [class*="HorizontalScroll"]') ||
    ['радостно', 'грустно', 'активно', 'спокойно', 'энергично', 'романтично', 'драйв', 'сон', 'фокус', 'меланхолия'].some(m => clean.includes(m))
  ) {
    return { category: 'mood', key: clean };
  }

  return null;
}

// Helper: update action buttons active/disabled state
function updateMixActionButtons(mixModal) {
  const applyBtn = mixModal.querySelector('[data-vk-mix-apply], button[type="submit"], [class*="actions"] button:last-child');
  const resetBtn = mixModal.querySelector('[data-vk-mix-reset], [class*="actions"] button:first-child');
  const hasSelected = mixModal.__mixSelection
    ? Object.values(mixModal.__mixSelection).some(Boolean)
    : mixModal.querySelectorAll('[data-vk-selected="true"]').length > 0;

  if (applyBtn) {
    if (hasSelected) {
      applyBtn.setAttribute('data-active', 'true');
      applyBtn.removeAttribute('disabled');
      applyBtn.setAttribute('aria-disabled', 'false');
      applyBtn.style.setProperty('background', 'linear-gradient(135deg, #0A84FF 0%, #0071E3 100%)', 'important');
      applyBtn.style.setProperty('background-color', '#0A84FF', 'important');
      applyBtn.style.setProperty('color', '#FFFFFF', 'important');
      applyBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.35)', 'important');
      applyBtn.style.setProperty('box-shadow', '0 4px 16px rgba(10, 132, 255, 0.55), inset 0 1px 1px rgba(255, 255, 255, 0.4)', 'important');
      applyBtn.style.setProperty('cursor', 'pointer', 'important');
      applyBtn.style.setProperty('opacity', '1', 'important');
      applyBtn.style.setProperty('pointer-events', 'auto', 'important');
    } else {
      applyBtn.removeAttribute('data-active');
      applyBtn.setAttribute('disabled', 'true');
      applyBtn.setAttribute('aria-disabled', 'true');
      applyBtn.style.setProperty('background', 'rgba(255, 255, 255, 0.08)', 'important');
      applyBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.08)', 'important');
      applyBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.35)', 'important');
      applyBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.1)', 'important');
      applyBtn.style.setProperty('box-shadow', 'none', 'important');
      applyBtn.style.setProperty('cursor', 'not-allowed', 'important');
      applyBtn.style.setProperty('opacity', '0.55', 'important');
      applyBtn.style.setProperty('pointer-events', 'none', 'important');
    }
  }

  if (resetBtn) {
    if (hasSelected) {
      resetBtn.setAttribute('data-active', 'true');
      resetBtn.removeAttribute('disabled');
      resetBtn.setAttribute('aria-disabled', 'false');
      resetBtn.style.setProperty('background', 'rgba(255, 255, 255, 0.12)', 'important');
      resetBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.12)', 'important');
      resetBtn.style.setProperty('color', '#FFFFFF', 'important');
      resetBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.2)', 'important');
      resetBtn.style.setProperty('box-shadow', '0 2px 8px rgba(0, 0, 0, 0.25)', 'important');
      resetBtn.style.setProperty('cursor', 'pointer', 'important');
      resetBtn.style.setProperty('opacity', '1', 'important');
      resetBtn.style.setProperty('pointer-events', 'auto', 'important');
    } else {
      resetBtn.removeAttribute('data-active');
      resetBtn.setAttribute('disabled', 'true');
      resetBtn.setAttribute('aria-disabled', 'true');
      resetBtn.style.setProperty('background', 'rgba(255, 255, 255, 0.04)', 'important');
      resetBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.04)', 'important');
      resetBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.28)', 'important');
      resetBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.08)', 'important');
      resetBtn.style.setProperty('box-shadow', 'none', 'important');
      resetBtn.style.setProperty('cursor', 'not-allowed', 'important');
      resetBtn.style.setProperty('opacity', '0.45', 'important');
      resetBtn.style.setProperty('pointer-events', 'none', 'important');
    }
  }
}

// Synchronize all chip glow states with strict single selection per category
function syncMixSelectionVisuals(mixModal) {
  if (!mixModal || !mixModal.__mixSelection) return;
  const sel = mixModal.__mixSelection;
  const chips = mixModal.querySelectorAll(
    '.vkuiChip, [class*="Chip"]:not([class*="__"]):not([class*="Group"]):not([class*="Select"]), .vkuiSegmentedControlItem, [class*="SegmentedControlItem"], [data-vk-mix-chip], button'
  );
  for (const chip of chips) {
    if (chip.hasAttribute('data-vk-mix-scroll-arrow-btn') || chip.closest('[data-vk-mix-scroll-arrow-wrap]')) continue;
    if (chip.hasAttribute('data-vk-mix-apply') || chip.hasAttribute('data-vk-mix-reset') || chip.hasAttribute('data-vk-mix-dismiss')) continue;

    const info = getMixOptionInfo(chip);
    if (!info) continue;

    if (sel[info.category] === info.key) {
      applyOptionGlow(chip);
    } else {
      removeOptionGlow(chip);
    }
  }

  updateMixActionButtons(mixModal);
}

// VK Mix Modal Liquid Glass DOM Enhancer & State Controller
function enhanceVkMixModal() {
  try {
    const dialogs = document.querySelectorAll(
      '[role="dialog"], .vkuiModalCard, .vkuiModalCardBase, .vkuiModalPage, [class*="ModalCard"], [class*="ModalPage"], .vkuiPopoutWrapper'
    );
    let mixModal = null;
    for (const d of dialogs) {
      if (d.id === 'vk-unified-lyrics-card' || d.closest('#vk-unified-lyrics-card')) continue;
      const text = d.textContent || '';
      if (text.includes('Настроить VK Микс') || text.includes('VK Микс') || (text.includes('НАСТРОЕНИЕ') && text.includes('УЗНАВАЕМОСТЬ'))) {
        mixModal = d;
        break;
      }
    }
    if (!mixModal) return;

    mixModal.setAttribute('data-vk-mix-modal', 'true');

    // 1. Manage Horizontal Scroll Carousel & Sleek Compact Arrow Button
    const scrollHost = mixModal.querySelector('.vkuiHorizontalScroll, [class*="HorizontalScroll"]');
    if (scrollHost) {
      scrollHost.style.setProperty('position', 'relative', 'important');
      scrollHost.style.setProperty('overflow', 'visible', 'important');
      const scrollIn = scrollHost.querySelector('.vkuiHorizontalScroll__in, [class*="HorizontalScroll__in"]') || scrollHost;

      // Mouse-wheel horizontal scrolling on the entire host
      if (!scrollHost.__wheelBound) {
        scrollHost.__wheelBound = true;
        scrollHost.addEventListener('wheel', (e) => {
          if (e.deltaY !== 0 || e.deltaX !== 0) {
            e.preventDefault();
            scrollVkMixCarousel(scrollHost, (e.deltaY || e.deltaX) > 0 ? 1 : -1);
          }
        }, { passive: false });
      }

      // Check if native arrow wrapper exists in DOM
      let arrowRightWrap = scrollHost.querySelector('.vkuiHorizontalScroll__arrow--right, [class*="HorizontalScroll__arrow--right"], .vkuiHorizontalScroll__arrow');
      if (!arrowRightWrap) {
        arrowRightWrap = document.createElement('div');
        arrowRightWrap.className = 'vkuiHorizontalScroll__arrow vkuiHorizontalScroll__arrow--right';
        arrowRightWrap.setAttribute('data-vk-mix-scroll-arrow-wrap', 'true');
        arrowRightWrap.innerHTML = `
          <button type="button" class="vkuiHorizontalScrollArrow" data-vk-mix-scroll-arrow-btn="true" aria-label="Прокрутить вправо">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
        `;
        scrollHost.appendChild(arrowRightWrap);
      }

      arrowRightWrap.setAttribute('data-vk-mix-scroll-arrow-wrap', 'true');
      arrowRightWrap.style.setProperty('display', 'flex', 'important');
      arrowRightWrap.style.setProperty('opacity', '1', 'important');
      arrowRightWrap.style.setProperty('visibility', 'visible', 'important');
      arrowRightWrap.style.setProperty('position', 'absolute', 'important');
      arrowRightWrap.style.setProperty('right', '0', 'important');
      arrowRightWrap.style.setProperty('top', '0', 'important');
      arrowRightWrap.style.setProperty('bottom', '0', 'important');
      arrowRightWrap.style.setProperty('width', '44px', 'important');
      arrowRightWrap.style.setProperty('align-items', 'center', 'important');
      arrowRightWrap.style.setProperty('justify-content', 'flex-end', 'important');
      arrowRightWrap.style.setProperty('pointer-events', 'none', 'important');
      arrowRightWrap.style.setProperty('background', 'linear-gradient(90deg, transparent 0%, rgba(22, 26, 38, 0.92) 100%)', 'important');
      arrowRightWrap.style.setProperty('z-index', '40', 'important');

      const arrowBtn = arrowRightWrap.querySelector('button, [class*="HorizontalScrollArrow"]');
      if (arrowBtn) {
        arrowBtn.setAttribute('data-vk-mix-scroll-arrow-btn', 'true');
        arrowBtn.style.setProperty('pointer-events', 'auto', 'important');
        arrowBtn.style.setProperty('width', '28px', 'important');
        arrowBtn.style.setProperty('height', '28px', 'important');
        arrowBtn.style.setProperty('min-width', '28px', 'important');
        arrowBtn.style.setProperty('min-height', '28px', 'important');
        arrowBtn.style.setProperty('border-radius', '50%', 'important');
        arrowBtn.style.setProperty('display', 'flex', 'important');
        arrowBtn.style.setProperty('align-items', 'center', 'important');
        arrowBtn.style.setProperty('justify-content', 'center', 'important');
        arrowBtn.style.setProperty('background', 'rgba(26, 30, 44, 0.95)', 'important');
        arrowBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.3)', 'important');
        arrowBtn.style.setProperty('box-shadow', '0 4px 14px rgba(0, 0, 0, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.25)', 'important');
        arrowBtn.style.setProperty('color', '#FFFFFF', 'important');
        arrowBtn.style.setProperty('cursor', 'pointer', 'important');
        arrowBtn.style.setProperty('opacity', '1', 'important');
        arrowBtn.style.setProperty('visibility', 'visible', 'important');

        if (!arrowBtn.__scrollHooked) {
          arrowBtn.__scrollHooked = true;
          arrowBtn.addEventListener('click', () => {
            scrollVkMixCarousel(scrollHost, 1);
          });
        }
      }
    }

    // 2. Identify Action Buttons ("Применить", "Сбросить")
    const buttons = mixModal.querySelectorAll('button, [role="button"]');
    for (const btn of buttons) {
      if (btn.hasAttribute('data-vk-mix-scroll-arrow-btn') || btn.closest('[data-vk-mix-scroll-arrow-wrap]')) continue;
      const text = (btn.textContent || '').trim().toLowerCase();
      if (text === 'применить') {
        btn.setAttribute('data-vk-mix-apply', 'true');
      } else if (text === 'сбросить') {
        btn.setAttribute('data-vk-mix-reset', 'true');
      } else if (btn.getAttribute('aria-label') === 'Закрыть' || btn.querySelector('svg[class*="dismiss"], svg[class*="cancel"], [class*="Dismiss"]')) {
        btn.setAttribute('data-vk-mix-dismiss', 'true');
      } else if (text && !text.includes('настроить')) {
        btn.setAttribute('data-vk-mix-chip', 'true');
      }
    }

    // 3. Identify and tag Category Chips, then initialize or sync selection
    const chips = mixModal.querySelectorAll(
      '.vkuiChip, [class*="Chip"]:not([class*="__"]):not([class*="Group"]):not([class*="Select"]), .vkuiSegmentedControlItem, [class*="SegmentedControlItem"], [data-vk-mix-chip], button'
    );
    for (const chip of chips) {
      if (chip.hasAttribute('data-vk-mix-scroll-arrow-btn') || chip.closest('[data-vk-mix-scroll-arrow-wrap]')) continue;
      if (chip.hasAttribute('data-vk-mix-apply') || chip.hasAttribute('data-vk-mix-reset') || chip.hasAttribute('data-vk-mix-dismiss')) continue;
      chip.setAttribute('data-vk-mix-chip', 'true');
    }

    if (!mixModal.__mixSelection) {
      mixModal.__mixSelection = { mood: null, familiarity: null, language: null };
      for (const chip of chips) {
        if (chip.hasAttribute('data-vk-mix-scroll-arrow-btn') || chip.closest('[data-vk-mix-scroll-arrow-wrap]')) continue;
        if (chip.hasAttribute('data-vk-mix-apply') || chip.hasAttribute('data-vk-mix-reset') || chip.hasAttribute('data-vk-mix-dismiss')) continue;

        const isNativeSelected =
          chip.getAttribute('aria-selected') === 'true' ||
          chip.getAttribute('aria-checked') === 'true' ||
          chip.classList.contains('vkuiChip--selected') ||
          chip.classList.contains('vkuiSegmentedControlItem--selected') ||
          !!chip.querySelector('input:checked');

        if (isNativeSelected) {
          const info = getMixOptionInfo(chip);
          if (info && !mixModal.__mixSelection[info.category]) {
            mixModal.__mixSelection[info.category] = info.key;
          }
        }
      }
    }

    // Always ensure visuals strictly reflect single selection per category
    syncMixSelectionVisuals(mixModal);

    // 4. Delegated Modal Click Handler (for scroll arrows, category selection, and reset)
    if (!mixModal.__mixMasterClickBound) {
      mixModal.__mixMasterClickBound = true;
      mixModal.addEventListener('click', (e) => {
        // Arrow button click -> scroll carousel
        const arrow = e.target.closest('[data-vk-mix-scroll-arrow-btn], .vkuiHorizontalScrollArrow, [class*="HorizontalScrollArrow"]');
        if (arrow) {
          const host = mixModal.querySelector('.vkuiHorizontalScroll, [class*="HorizontalScroll"]');
          scrollVkMixCarousel(host, 1);
          return;
        }

        // Reset button click -> deselect all categories
        const resetBtn = e.target.closest('[data-vk-mix-reset]');
        if (resetBtn) {
          mixModal.__mixSelection = { mood: null, familiarity: null, language: null };
          syncMixSelectionVisuals(mixModal);
          return;
        }

        // Close / dismiss button click
        if (e.target.closest('[data-vk-mix-dismiss], [class*="dismiss" i], .box_x_button')) {
          return;
        }

        // Apply button click
        if (e.target.closest('[data-vk-mix-apply]')) {
          return;
        }

        // Category option click
        const option = e.target.closest(
          '.vkuiChip, [class*="Chip"], .vkuiSegmentedControlItem, [class*="SegmentedControlItem"], [data-vk-mix-chip], button, label'
        );
        if (option && !option.closest('[data-vk-mix-scroll-arrow-wrap]')) {
          const pill = option.closest(
            '.vkuiChip, [class*="Chip"]:not([class*="__"]), .vkuiSegmentedControlItem, [class*="SegmentedControlItem"], [data-vk-mix-chip], button'
          ) || option;

          if (
            pill.hasAttribute('data-vk-mix-scroll-arrow-btn') ||
            pill.closest('[data-vk-mix-scroll-arrow-wrap]') ||
            pill.hasAttribute('data-vk-mix-apply') ||
            pill.hasAttribute('data-vk-mix-reset') ||
            pill.hasAttribute('data-vk-mix-dismiss')
          ) {
            return;
          }

          const info = getMixOptionInfo(pill);
          if (info) {
            if (!mixModal.__mixSelection) {
              mixModal.__mixSelection = { mood: null, familiarity: null, language: null };
            }

            // Strictly one choice per category: toggle off if clicking active option, or switch to new option
            if (mixModal.__mixSelection[info.category] === info.key) {
              mixModal.__mixSelection[info.category] = null;
            } else {
              mixModal.__mixSelection[info.category] = info.key;
            }

            syncMixSelectionVisuals(mixModal);
          }
        }
      }, false);
    }
  } catch (e) { }
}

const vkMixObserver = new MutationObserver(() => {
  enhanceVkMixModal();
});
try {
  if (document.body) {
    vkMixObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'aria-checked', 'aria-pressed'] });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      vkMixObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'aria-checked', 'aria-pressed'] });
    });
  }
} catch (e) { }

// Update selected states immediately on click
document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-vk-mix-chip], .vkuiChip, [class*="Chip"], .vkuiSegmentedControlItem');
  if (chip && chip.closest('[data-vk-mix-modal]')) {
    setTimeout(enhanceVkMixModal, 30);
    setTimeout(enhanceVkMixModal, 150);
  }
}, true);

function decodeHtml(html) {
  if (!html || typeof html !== 'string') return '';
  if (!html.includes('&')) return html;

  let text = html;
  for (let pass = 0; pass < 2; pass++) {
    if (!text.includes('&')) break;
    const prev = text;
    text = text
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&#039;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&#x2F;/g, '/')
      .replace(/&#96;/g, '`')
      .replace(/&laquo;/g, '«')
      .replace(/&raquo;/g, '»')
      .replace(/&ndash;/g, '–')
      .replace(/&mdash;/g, '—');

    if (text.includes('&#') || text.includes('&')) {
      try {
        const txt = document.createElement('textarea');
        txt.innerHTML = text;
        text = txt.value;
      } catch (e) { }
    }
    if (text === prev) break;
  }

  return text;
}

function cleanTitle(title) {
  if (!title || typeof title !== 'string') return '';
  return decodeHtml(title).trim();
}

function cleanArtist(artist) {
  if (!artist || typeof artist !== 'string') return '';
  const decoded = decodeHtml(artist);
  const parts = decoded.split(',').map(s => s.trim()).filter(Boolean);
  const seen = new Set();
  const deduped = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      deduped.push(part);
    }
  }
  return deduped.join(', ');
}

function areArtistsRelated(art1, art2) {
  if (!art1 || !art2) return true;
  const a1 = art1.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const a2 = art2.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  for (const p1 of a1) {
    for (const p2 of a2) {
      if (p1 === p2 || p1.includes(p2) || p2.includes(p1)) return true;
    }
  }
  return false;
}

function resolveBestArtist(currentArt, incomingArt) {
  const cur = cleanArtist(currentArt);
  const inc = cleanArtist(incomingArt);
  if (!cur) return inc;
  if (!inc) return cur;
  if (cur === inc) return cur;

  const curParts = cur.split(',').map(s => s.trim()).filter(Boolean);
  const incParts = inc.split(',').map(s => s.trim()).filter(Boolean);

  // If incoming has strictly more collaborating artists, prefer it
  if (incParts.length > curParts.length) {
    return inc;
  }
  // If current has strictly more collaborating artists, retain it
  if (curParts.length > incParts.length) {
    return cur;
  }

  // If both have same number of artists, prefer longer/more descriptive
  if (inc.length > cur.length && inc.toLowerCase().includes(cur.toLowerCase())) {
    return inc;
  }
  if (cur.length >= inc.length && cur.toLowerCase().includes(inc.toLowerCase())) {
    return cur;
  }

  // Stable default to prevent jitter
  return cur;
}

function getCoverQuality(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('http')) return 0;
  if (url.includes('1000x1000') || url.includes('600x600') || url.includes('512x512')) return 4;
  if (url.includes('300x300') || url.includes('400x400')) return 3;
  if (url.includes('200x200') || url.includes('150x150')) return 2;
  if (url.includes('100x100') || url.includes('68x68') || url.includes('50x50')) return 1;
  return 2;
}

function resolveBestCover(currentCover, incomingCover) {
  const cur = (currentCover && typeof currentCover === 'string' && currentCover.startsWith('http')) ? currentCover.trim() : '';
  const inc = (incomingCover && typeof incomingCover === 'string' && incomingCover.startsWith('http')) ? incomingCover.trim() : '';

  if (!cur) return inc;
  if (!inc) return cur;
  if (cur === inc) return cur;

  const curQ = getCoverQuality(cur);
  const incQ = getCoverQuality(inc);

  // Upgrade only if incoming is strictly higher resolution
  if (incQ > curQ) {
    return inc;
  }
  // Keep existing cover to avoid image decode swapping & flicker
  return cur;
}

function updateAppBackgroundAura(coverUrl, isPlaying) {
  let appAura = document.getElementById('vk-app-background-aura');
  if (!appAura && document.body) {
    appAura = document.createElement('div');
    appAura.id = 'vk-app-background-aura';
    appAura.style.position = 'fixed';
    appAura.style.inset = '-60px';
    appAura.style.width = 'calc(100vw + 120px)';
    appAura.style.height = 'calc(100vh + 120px)';
    appAura.style.pointerEvents = 'none';
    appAura.style.backgroundSize = 'cover';
    appAura.style.backgroundPosition = 'center';
    appAura.style.backgroundRepeat = 'no-repeat';
    appAura.style.zIndex = '0';
    document.body.prepend(appAura);
  }
  if (!appAura) return;

  if (coverUrl && coverUrl.startsWith('http')) {
    if (appAura.__currentCover !== coverUrl) {
      appAura.__currentCover = coverUrl;
      appAura.style.backgroundImage = `url("${coverUrl}")`;
      updateGeniusAccentColor(coverUrl);
    }
    appAura.style.display = 'block';
  } else {
    appAura.style.display = 'none';
  }

  appAura.setAttribute('data-paused', String(!isPlaying));
}

function setTrackMetadata(newTitle, newArtist, newCover, newFullId) {
  const cleanNewTitle = cleanTitle(newTitle);
  const cleanNewArtist = cleanArtist(newArtist);
  const cleanIncomingCover = (newCover && typeof newCover === 'string' && newCover.startsWith('http')) ? newCover.trim() : '';
  const cleanNewFullId = (newFullId && typeof newFullId === 'string') ? newFullId.trim() : '';

  if (!cleanNewTitle && !cleanNewArtist && !cleanNewFullId) return;

  const currentTitle = cleanTitle(currentTrack.title);
  const currentArtist = cleanArtist(currentTrack.artist);

  const titleDiffers = cleanNewTitle && currentTitle && (cleanNewTitle.toLowerCase() !== currentTitle.toLowerCase());
  const artistCompletelyDifferent = currentArtist && cleanNewArtist && !areArtistsRelated(currentArtist, cleanNewArtist);
  const isDifferentTrack = titleDiffers || artistCompletelyDifferent;

  if (isDifferentTrack) {
    if (cleanNewTitle) currentTrack.title = cleanNewTitle;
    if (cleanNewArtist) currentTrack.artist = cleanNewArtist;
    currentTrack.coverUrl = cleanIncomingCover;
    currentTrack.fullId = cleanNewFullId;
    currentTrack.currentTime = 0;
    currentTrack.duration = 0;
    updateLyricsProgressBar(0, 0);

    const audios = document.querySelectorAll('audio');
    for (const a of audios) {
      if (a.currentTime > 0.5) {
        try { a.currentTime = 0; } catch (e) { }
      }
    }

    sendTrackUpdate(true);
    updateAppBackgroundAura(currentTrack.coverUrl, currentTrack.isPlaying);
    try { vkGeniusOnTrackChanged(); } catch (e) { }
    return;
  }

  if (cleanNewTitle && !currentTrack.title) {
    currentTrack.title = cleanNewTitle;
    try { vkGeniusOnTrackChanged(); } catch (e) { }
  }

  if (cleanNewArtist) {
    currentTrack.artist = resolveBestArtist(currentTrack.artist, cleanNewArtist);
  }

  if (cleanIncomingCover) {
    currentTrack.coverUrl = resolveBestCover(currentTrack.coverUrl, cleanIncomingCover);
  }

  if (cleanNewFullId) {
    currentTrack.fullId = cleanNewFullId;
  }
}

let lastSentPayload = '';
let lastTrackIdentifier = '';

function updateLyricsProgressBar(currentTime, duration) {
  try {
    let dur = (Number.isFinite(duration) && duration > 0) ? duration : (Number.isFinite(currentTrack.duration) && currentTrack.duration > 0 ? currentTrack.duration : 0);
    let cur = (Number.isFinite(currentTime) && currentTime >= 0) ? currentTime : (Number.isFinite(currentTrack.currentTime) && currentTrack.currentTime >= 0 ? currentTrack.currentTime : 0);

    const pct = (dur > 0 && cur >= 0) ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
    const pctStr = pct.toFixed(2) + '%';

    const fill = document.getElementById('vk-lyrics-progress-fill') ||
      document.querySelector('[data-testid="audio_lyrics_progress_bar"] [class*="ss1XxS"]');
    if (fill) {
      fill.style.setProperty('width', pctStr, 'important');
      fill.style.setProperty('background', '#FFFFFF', 'important');
      fill.style.setProperty('background-color', '#FFFFFF', 'important');
      fill.style.setProperty('height', '100%', 'important');
      fill.style.setProperty('border-radius', '2px', 'important');
    }

    // Keep lyrics modal time pill in exact sync with current playback time
    const timeSpan = document.getElementById('vk-lyrics-time-pill') ||
      document.querySelector('[data-testid="audio_lyrics_progress_time"] span, [data-testid="audio_lyrics_progress_time"] h4, [data-testid="audio_lyrics_progress_time"]');
    if (timeSpan) {
      const m = Math.floor(cur / 60);
      const s = Math.floor(cur % 60);
      const str = `${m}:${s < 10 ? '0' : ''}${s}`;
      const inner = timeSpan.querySelector('span') || timeSpan;
      if (inner && inner.textContent !== str && !inner.querySelector('*')) {
        inner.textContent = str;
      }
    }
  } catch (e) { }
}


function sendTrackUpdate(force = false) {
  if (!currentTrack.title && !currentTrack.artist) {
    return;
  }

  const curId = (currentTrack.title + '---' + currentTrack.artist).toLowerCase();
  if (curId !== lastTrackIdentifier) {
    lastTrackIdentifier = curId;
    setTimeout(() => {
      sendCommandToPage('getPlaylist');
      collectAndSendPlaylist();
    }, 100);
  }

  const safeDuration = (Number.isFinite(currentTrack.duration) && currentTrack.duration > 0) ? Math.round(currentTrack.duration) : 0;
  const safeCurrentTime = (Number.isFinite(currentTrack.currentTime) && currentTrack.currentTime >= 0) ? Math.round(currentTrack.currentTime) : 0;

  updateLyricsProgressBar(currentTrack.currentTime, currentTrack.duration);

  const payload = JSON.stringify({
    fullId: currentTrack.fullId || '',
    title: currentTrack.title,
    artist: cleanArtist(currentTrack.artist),
    coverUrl: currentTrack.coverUrl,
    isPlaying: currentTrack.isPlaying,
    isAdded: currentTrack.isAdded,
    isShuffle: currentTrack.isShuffle,
    isRepeat: currentTrack.isRepeat,
    repeatMode: currentTrack.repeatMode || (currentTrack.isRepeat ? 'all' : 'none'),
    volume: currentTrack.volume,
    duration: safeDuration,
    currentTime: safeCurrentTime
  });

  if (force || payload !== lastSentPayload) {
    lastSentPayload = payload;
    const trackToSend = Object.assign({}, currentTrack, {
      duration: safeDuration,
      currentTime: safeCurrentTime
    });
    try {
      ipcRenderer.send('player:track-update', trackToSend);
    } catch (e) { }
    try {
      ipcRenderer.sendToHost('player:track-update', trackToSend);
    } catch (e) { }
  }
}

// 1. Direct In-Page CSS: Full Liquid Glass Theme for VK + Left-Offset Zeroing
const pureMusicCss = `/* ==========================================================================
   VK Music Desktop - Apple iOS 18 "Liquid Glass" Dedicated Music Styling
   Completely removes all social network clutter, sidebars & offsets
   into a state-of-the-art Control Center liquid glass music player.
   ========================================================================== */

/* 1. HIDE ALL SIDEBARS & REDUNDANT SOCIAL CLUTTER (Zero left gap) */
#layout_sidebar,
[class*="LayoutWrapper__sidebar"],
[class*="layout_sidebar"],
#side_bar,
#side_bar_inner,
#side_bar_wrap,
.side_bar_nav,
.vkuiSplitCol--side,
[class*="SplitCol--side"],
.vkuiSplitLayout__side,
.vkuiSplitLayout>aside,
aside,
aside[class*="SplitCol"],
.LeftMenu,
[class*="LeftMenu"],
[class*="left_menu"],
nav[aria-label="Основное"],
nav[aria-label="Основная"],
[data-testid="sidebar"],
[data-testid="left-menu"],
#ads_left,
#left_blocks,
.left_block,
.apps_ads_block,
.banner_wrap,
.feed_ad,
.ads_ad_box,
[data-ad-block],
[class*="AdsLeft"],
[class*="LeftAds"] {
  display: none !important;
  visibility: hidden !important;
  width: 0px !important;
  min-width: 0px !important;
  max-width: 0px !important;
  height: 0px !important;
  margin: 0px !important;
  padding: 0px !important;
  flex: 0 0 0px !important;
  position: absolute !important;
  left: -9999px !important;
  top: -9999px !important;
  pointer-events: none !important;
  overflow: hidden !important;
  opacity: 0 !important;
}

/* 2. HIDE TOP HEADER (REPLACED BY OUR TITLEBAR) */
#page_header,
#page_header_wrap,
#page_header_cont,
#top_nav,
header.HeaderNav__header,
[class*="HeaderNav__header"],
header[class*="HeaderNav"],
.vkuiEpic__header,
[data-testid="page_header"] {
  position: fixed !important;
  top: -9999px !important;
  left: -9999px !important;
  width: 1px !important;
  height: 1px !important;
  max-height: 1px !important;
  min-height: 0 !important;
  opacity: 0.001 !important;
  display: block !important;
  visibility: visible !important;
  z-index: -9999 !important;
  overflow: hidden !important;
  clip: rect(0, 1px, 1px, 0) !important;
}

/* 3. KEEP VK PLAYERS RENDERING OFFSCREEN SO CONTROLS REMAIN FUNCTIONAL */
[data-testid="AudioPage_PlayerBlock"],
[data-testid="AudioPlayerBlock_LayoutGroups"],
.top_audio_player,
.audio_page_player,
.audio_page_player_wrap,
.audio_page_player_placeholder,
[class*="AudioPlayerSticky"],
[class*="StickyPlayer"],
[data-testid="audio_page_player"] {
  position: fixed !important;
  top: -9999px !important;
  left: -9999px !important;
  width: 1px !important;
  height: 1px !important;
  max-height: 1px !important;
  min-height: 0 !important;
  opacity: 0.001 !important;
  display: block !important;
  visibility: visible !important;
  z-index: -9999 !important;
  overflow: hidden !important;
  clip: rect(0, 1px, 1px, 0) !important;
}

/* 4. HIDE CHAT DOCKS & FLOATING MESSENGER & ADS */
#chat_onl_wrap,
.ChatWidget,
[class*="ChatWidget"],
#chat_friends,
.fc_tab,
.ChatFloatingDock,
[class*="FloatingDock"],
.ChatList,
[class*="ChatList"],
.FastChat,
#fc_chat,
[class*="MessengerFloatingDock"],
[class*="MessengerDock"],
[class*="FloatingMessenger"],
#footer_wrap,
.footer_wrap,
.page_footer,
.audio_ad_active,
.AudioPlayerAds,
.audio_ads_block,
.audio_ad_wrap,
[class*="AudioAd"],
[class*="audio_ad"] {
  display: none !important;
  visibility: hidden !important;
  width: 0 !important;
  height: 0 !important;
  pointer-events: none !important;
}

/* 5. ELIMINATE ALL ASYMMETRIC OFFSETS & OVERRIDE CSS VARIABLES */
:root,
html,
body,
.vkuiAppRoot,
[class*="vkuiAppRoot"],
.vkuiSplitLayout,
[class*="SplitLayout"],
.vkuiTheme,
[class*="vkuiTheme"],
[class*="vkuiConfigProvider"] {
  --vkui--size_sidebar_width: 0px !important;
  --vkui--size_sidebar_min_width: 0px !important;
  --vkui--size_sidebar_max_width: 0px !important;
  --vkui--size_sidebar_width_regular: 0px !important;
  --vkui--size_sidebar_width_compact: 0px !important;
  --vkui--size_sidebar: 0px !important;
  --left_menu_width: 0px !important;
  --side_bar_width: 0px !important;
  --layout_sidebar_width: 0px !important;
  --layout-sidebar-width: 0px !important;
  --layout_content_offset: 0px !important;
  --content_width: 100% !important;
  --page_width: 100% !important;
  --vkui--color_accent_themed: #FFFFFF !important;
  --vkui--color_accent_themed--hover: #FFFFFF !important;
  --vkui--color_accent_themed--active: #D4D6E0 !important;
  --vkui--color_background_accent_themed: rgba(255, 255, 255, 0.12) !important;
  --vkui--color_background_accent_themed--hover: rgba(255, 255, 255, 0.2) !important;
  --vkui--color_icon_accent_themed: #FFFFFF !important;
  --vkui--color_text_accent_themed: #FFFFFF !important;
  --vkui--color_background_content: transparent !important;
  --vkui--color_background: transparent !important;
  --vkui--color_background_secondary: rgba(255, 255, 255, 0.05) !important;
  --vkui--color_background_tertiary: rgba(255, 255, 255, 0.08) !important;
  --vkui--color_track_background: rgba(255, 255, 255, 0.12) !important;
  --vkui--color_track_buffer: rgba(255, 255, 255, 0.22) !important;
  --vkui--color_stroke_accent_themed: rgba(255, 255, 255, 0.25) !important;
  --accent: #FFFFFF !important;
  --link_color: #A6AABF !important;
}

html,
body {
  background:
    radial-gradient(ellipse at 15% 10%, rgba(68, 62, 110, 0.28) 0%, transparent 55%),
    radial-gradient(ellipse at 85% 20%, rgba(45, 75, 115, 0.22) 0%, transparent 55%),
    radial-gradient(ellipse at 50% 85%, rgba(60, 45, 95, 0.18) 0%, transparent 60%),
    radial-gradient(circle at 50% 40%, #161823 0%, #0c0d12 100%) fixed !important;
  background-color: #0c0d12 !important;
  color: #FFFFFF !important;
  overflow-x: hidden !important;
  margin: 0 !important;
  padding: 0 !important;
  width: 100% !important;
  height: 100% !important;
}

#root,
.vkuiAppRoot,
[class*="vkuiAppRoot"] {
  background: transparent !important;
  background-color: transparent !important;
}

#vk-app-background-aura {
  position: fixed !important;
  inset: -60px !important;
  width: calc(100vw + 120px) !important;
  height: calc(100vh + 120px) !important;
  pointer-events: none !important;
  background-size: cover !important;
  background-position: center !important;
  background-repeat: no-repeat !important;
  filter: blur(85px) saturate(220%) brightness(0.65) !important;
  opacity: 0.38 !important;
  z-index: 0 !important;
  transform: scale(1.08) translateZ(0) !important;
  will-change: transform, opacity, filter !important;
  transition: opacity 0.5s ease-out, filter 0.5s ease-out !important;
}

#vk-app-background-aura[data-paused="true"] {
  opacity: 0.18 !important;
  filter: blur(95px) saturate(170%) brightness(0.50) !important;
}

/* Force SplitLayout & LayoutWrapper to full-width container */
.vkuiSplitLayout,
[class*="SplitLayout"],
.vkuiSplitLayout__inner,
[class*="SplitLayout__inner"],
[class*="LayoutWrapper__root"],
[class*="LayoutWrapper__inner"],
[class*="LayoutWrapper__body"] {
  width: 100% !important;
  max-width: 100% !important;
  min-width: 0 !important;
  margin: 0 !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
  padding: 0 !important;
  padding-left: 0 !important;
  padding-right: 0 !important;
  box-sizing: border-box !important;
}

/* Expand all main layout containers to 100% width with 0 left offset */
#page_layout,
[class*="LayoutWrapper__inner"],
[class*="LayoutWrapper__body"],
#layout_wrapper_root,
[class*="LayoutWrapper__root"],
.vkuiSplitCol--main,
[class*="SplitCol--main"],
.vkuiSplitLayout__main,
[class*="SplitLayout__main"],
.vkuiSplitCol:not(.vkuiSplitCol--side):not([class*="SplitCol--side"]),
.vkuiSplitCol__in,
[class*="SplitCol__in"],
[class*="SplitCol__inner"],
#page_wrap,
#wrap1,
#wrap2,
#wrap3 {
  width: 100% !important;
  max-width: 100% !important;
  min-width: 0 !important;
  margin: 0 !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
  padding: 0 !important;
  padding-left: 0 !important;
  padding-right: 0 !important;
  left: 0 !important;
  right: 0 !important;
  transform: none !important;
  float: none !important;
  flex: 1 1 100% !important;
  grid-column: 1 / -1 !important;
  box-sizing: border-box !important;
  background: transparent !important;
}

/* Symmetrical 18px padding on the main content container */
#page_body,
[class*="LayoutWrapper__content"],
#spa_layout_content,
.wide_column,
#content,
.audio_page_layout,
.AudioPageLayout {
  width: 100% !important;
  max-width: 100% !important;
  min-width: 0 !important;
  margin: 0 !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
  padding-top: 14px !important;
  padding-bottom: 30px !important;
  padding-left: 18px !important;
  padding-right: 18px !important;
  box-sizing: border-box !important;
  background: transparent !important;
}

/* Inner content containers: prevent duplicate padding */
[class*="LayoutWrapper__content"] [class*="LayoutWrapper__content"],
[class*="LayoutWrapper__content"] .AudioPage__content,
[class*="LayoutWrapper__content"] .audio_content,
[class*="LayoutWrapper__content"] .Catalog,
#page_body .AudioPage__content,
#page_body .audio_content,
#page_body .Catalog,
.audio_page_layout .audio_content,
.AudioPageLayout .audio_content,
.AudioPage__content {
  padding-left: 0 !important;
  padding-right: 0 !important;
  padding-top: 0 !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
}

.Catalog,
#audios_list {
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
  width: 100% !important;
  max-width: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  box-sizing: border-box !important;
  background: transparent !important;
}

/* ==========================================================================
   Apple iOS 18 "Liquid Glass" Sections (ПОСТОЯННЫЙ ЭФФЕКТ СВЕЧЕНИЯ И ОБЪЕМА)
   ========================================================================== */
.CatalogBlock,
[class*="CatalogBlock"]:not([class*="__"]),
.CatalogSection,
[class*="CatalogSection"]:not([class*="__"]):not([class*="items"]):not([class*="Items"]),
.MusicCatalogBlock,
[class*="MusicCatalogBlock"],
.vkuiGroup,
[class*="vkuiGroup"]:not([class*="__"]),
.audio_content > .vkuiGroup,
.audio_page_layout .vkuiGroup,
[class*="GroupCard"],
[class*="Group__root"],
.vkitGroupCard__root,
.vkitInternalGroupCard,
[class*="SectionWrapper"]:not([class*="__"]),
.PageBlock,
.page_block,
[data-zalupify-glass="true"] {
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
  position: relative !important;
  z-index: 2 !important;

  /* Постоянный подъем блока */
  transform: translateY(-1px) !important;

  /* Яркая стеклянная основа */
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.08) 0%, rgba(20, 24, 38, 0.42) 100%) !important;
  background-color: rgba(18, 22, 34, 0.38) !important;
  backdrop-filter: blur(45px) saturate(220%) contrast(105%) !important;
  -webkit-backdrop-filter: blur(45px) saturate(220%) contrast(105%) !important;

  /* Яркие стеклянные грани */
  border: 1px solid rgba(255, 255, 255, 0.26) !important;
  border-top: 1.5px solid rgba(255, 255, 255, 0.55) !important;
  border-radius: 22px !important;

  /* Полный постоянный набор объемных теней без голубого ореола */
  box-shadow: inset 0 1.5px 2.5px rgba(255, 255, 255, 0.50),
    0 18px 48px rgba(0, 0, 0, 0.60) !important;

  padding: 16px 20px !important;
  margin-bottom: 16px !important;
  box-sizing: border-box !important;
}

/* При наведении сохраняем тот же максимальный объем */
.CatalogBlock:hover,
[class*="CatalogBlock"]:hover,
.CatalogSection:hover,
[class*="CatalogSection"]:hover,
[class*="GroupCard"]:hover,
.vkuiGroup:hover,
[class*="SectionWrapper"]:hover {
  transform: translateY(-1px) !important;
  border-color: rgba(255, 255, 255, 0.26) !important;
  border-top-color: rgba(255, 255, 255, 0.55) !important;
  box-shadow: inset 0 1.5px 2.5px rgba(255, 255, 255, 0.50),
    0 18px 48px rgba(0, 0, 0, 0.60) !important;
}

/* Обнуление внутренних контейнеров (ровно один раз) */
.CatalogBlock .CatalogBlock,
.CatalogBlock .CatalogSection,
.CatalogSection .CatalogSection,
.CatalogBlock [class*="GroupCard"],
.CatalogBlock [class*="InternalGroup"],
.CatalogBlock .vkitInternalGroupCard,
.CatalogBlock .vkuiGroup,
.CatalogSection .vkuiGroup,
.CatalogBlock .vkuiHorizontalScroll,
.CatalogBlock .vkuiHorizontalScroll__in,
.CatalogBlock .vkuiCardScroll,
.CatalogBlock .vkuiCardScroll__slider,
.CatalogBlock [class*="HorizontalScroll"],
.CatalogBlock [class*="CardScroll"],
.CatalogBlock [class*="SliderBlock"],
.CatalogBlock [class*="SectionWrapper"],
.CatalogSection [class*="GroupCard"],
.CatalogSection [class*="InternalGroup"],
.CatalogSection .vkitInternalGroupCard,
.CatalogSection .vkuiHorizontalScroll,
.CatalogSection .vkuiHorizontalScroll__in,
.CatalogSection [class*="HorizontalScroll"],
.CatalogSection [class*="CardScroll"],
.CatalogSection [class*="SectionWrapper"],
.vkuiGroup .vkuiInternalGroup,
.vkuiGroup .vkitInternalGroupCard,
.vkuiGroup [class*="InternalGroup"],
.vkuiGroup [class*="GroupCard"],
.vkuiGroup .vkuiHorizontalScroll,
.vkuiGroup [class*="HorizontalScroll"],
.vkuiGroup__in,
[class*="vkuiGroup__in"],
.CatalogBlock__items,
[class*="CatalogBlock__items"],
.CatalogSection__items,
[class*="CatalogSection__items"],
.vkuiInternalGroup,
[class*="InternalGroup"],
.vkitInternalGroupCard,
[class*="InternalGroupCard"] {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  padding: 0 !important;
}

/* Tabs: iOS 18 Control Center Pill Capsules */
.ui_tabs_header,
.ui_tabs,
.vkuiInternalTabs,
[class*="InternalTabs"] {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  border-bottom: none !important;
  margin-bottom: 22px !important;
  padding: 4px 0 !important;
  background: transparent !important;
}

.ui_tab,
.vkuiInternalTabs a,
[class*="InternalTabs"] a {
  background: rgba(255, 255, 255, 0.05) !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  border-radius: 20px !important;
  padding: 8px 20px !important;
  color: #A6AABF !important;
  font-weight: 500 !important;
  font-size: 13.5px !important;
  backdrop-filter: blur(25px) !important;
  -webkit-backdrop-filter: blur(25px) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.15) !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
  margin-right: 4px !important;
}

.ui_tab:hover,
.vkuiInternalTabs a:hover,
[class*="InternalTabs"] a:hover {
  background: rgba(255, 255, 255, 0.12) !important;
  color: #FFFFFF !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
  transform: scale(1.03) !important;
}

.ui_tab.ui_tab_sel,
.ui_tabs_header .ui_tab_sel,
.ui_tabs .ui_tab_sel,
.vkuiInternalTabs [aria-selected="true"],
[class*="InternalTabs"] [aria-selected="true"] {
  background: rgba(255, 255, 255, 0.2) !important;
  border-color: rgba(255, 255, 255, 0.35) !important;
  color: #FFFFFF !important;
  font-weight: 600 !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.45), 0 4px 16px rgba(0, 0, 0, 0.3) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.35) !important;
}

/* Secondary header actions (Upload, Sort, Playlist) */
.AudioHeaderActions,
.CatalogSection__headerActions {
  display: flex !important;
  gap: 8px !important;
}

.AudioHeaderActions button,
.CatalogSection__headerActions button,
.CatalogSection__headerActions a {
  background: rgba(255, 255, 255, 0.06) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 50% !important;
  width: 34px !important;
  height: 34px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  backdrop-filter: blur(20px) !important;
  color: #FFFFFF !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
  transition: all 0.18s ease !important;
}

.AudioHeaderActions button:hover,
.CatalogSection__headerActions button:hover {
  background: rgba(255, 255, 255, 0.15) !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
  transform: scale(1.08) !important;
}

/* Search Bar: Frosted Liquid Pill */
.ui_search_input_block,
[class*="SearchInput"] {
  background: rgba(255, 255, 255, 0.06) !important;
  backdrop-filter: blur(30px) !important;
  -webkit-backdrop-filter: blur(30px) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 24px !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.2) !important;
  padding: 3px 16px !important;
  transition: all 0.2s ease !important;
  margin-bottom: 24px !important;
}

.ui_search_input_block:focus-within,
[class*="SearchInput"]:focus-within {
  background: rgba(255, 255, 255, 0.1) !important;
  border-color: rgba(255, 255, 255, 0.3) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.35), 0 0 16px rgba(255, 255, 255, 0.1) !important;
}

.ui_search_input_block input,
[class*="SearchInput"] input {
  color: #FFFFFF !important;
}

/* Elevate any search bar, search block, or container containing search focus or dropdown */
.ui_search_wrap,
.audio_search_wrap,
.ui_search,
.audio_page__search,
[class*="audio_page__search"],
[class*="SearchWrap"],
[class*="Search__wrap"],
[class*="Catalog__search"],
.Catalog__search,
[data-testid="audio_search_input"],
.ui_search_input_block,
[class*="SearchInput"],
.CatalogBlock:has(input),
.CatalogSection:has(input),
.MusicCatalogBlock:has(input),
.vkuiGroup:has(input),
[class*="CatalogBlock"]:has(input),
[class*="CatalogSection"]:has(input),
[class*="vkuiGroup"]:has(input),
div:has(> .ui_search),
div:has(> [class*="SearchInput"]),
div:has(> .ui_search_input_block),
div:has(> .ui_search_wrap),
.CatalogBlock:focus-within,
[class*="CatalogBlock"]:focus-within,
.CatalogSection:focus-within,
[class*="CatalogSection"]:focus-within,
.MusicCatalogBlock:focus-within,
[class*="MusicCatalogBlock"]:focus-within,
.vkuiGroup:focus-within,
[class*="vkuiGroup"]:focus-within,
.CatalogBlock:has(input:focus),
.CatalogSection:has(input:focus),
.CatalogBlock:has([class*="search" i]),
.CatalogSection:has([class*="search" i]),
.CatalogBlock:has([class*="Search" i]),
.CatalogSection:has([class*="Search" i]),
.CatalogBlock:has([class*="suggest" i]),
.CatalogSection:has([class*="suggest" i]),
.CatalogBlock:has([class*="Suggest" i]),
.CatalogSection:has([class*="Suggest" i]),
.CatalogBlock:has([class*="dropdown" i]),
.CatalogSection:has([class*="dropdown" i]),
.CatalogBlock:has(.ui_search_suggestions),
.CatalogSection:has(.ui_search_suggestions),
.CatalogBlock:has([class*="SearchResults"]),
.CatalogSection:has([class*="SearchResults"]),
.CatalogBlock:has([class*="Search_results"]),
div:has(> [class*="SearchSuggestions"]),
div:has(> [class*="SearchResults"]),
div:has(> .ui_search_suggestions) {
  position: relative !important;
  z-index: 100000 !important;
  overflow: visible !important;
}

/* Ensure all search dropdowns, suggestions and popups have a high z-index and are fully visible */
.ui_search_suggestions,
[class*="SearchSuggestions"],
[class*="Search__suggestions"],
[class*="SearchDropdown"],
[class*="Search__dropdown"],
[class*="SearchResults"],
[class*="SearchResults__dropdown"],
[class*="SearchPopup"],
.ui_search_results,
[class*="Search_results"],
.ui_search_custom_scroll,
.ui_search_filters_pane,
.vkuiPopper,
[class*="Popper"],
[class*="popper"],
[data-vkui-popper],
[class*="ActionSheet"],
.vkuiActionSheet {
  position: absolute !important;
  z-index: 2000000 !important;
  overflow: visible !important;
}

/* Section Headers ("Недавно прослушанные", "Плейлисты"...) */
.CatalogSection__title,
.CatalogSectionHeader__title,
.audio_page__title {
  font-size: 17px !important;
  font-weight: 700 !important;
  color: #FFFFFF !important;
  letter-spacing: -0.2px !important;
}

.CatalogSection__more,
.CatalogSectionHeader__more,
.CatalogSection__headerAction {
  color: #9DA3BC !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  transition: color 0.15s ease !important;
}

.CatalogSection__more:hover,
.CatalogSectionHeader__more:hover {
  color: #FFFFFF !important;
}

/* Track Rows: Floating Translucent Liquid Cards */
.audio_row {
  border-radius: 12px !important;
  padding: 8px 14px !important;
  background: rgba(255, 255, 255, 0.02) !important;
  border: 1px solid transparent !important;
  margin-bottom: 4px !important;
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

.audio_row:hover {
  background: rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border-color: rgba(255, 255, 255, 0.15) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.2), 0 4px 14px rgba(0, 0, 0, 0.25) !important;
  transform: translateY(-1px) !important;
}

.audio_row.audio_row_current,
.audio_row.audio_row_playing,
[class*="AudioRow--current"],
[class*="AudioRow--playing"] {
  background: rgba(255, 255, 255, 0.13) !important;
  backdrop-filter: blur(25px) !important;
  -webkit-backdrop-filter: blur(25px) !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.35), 0 6px 20px rgba(0, 0, 0, 0.35) !important;
  border-left: 3px solid #FFFFFF !important;
}

.audio_row__cover,
.audio_row_current .audio_row__cover,
.audio_row__cover_back {
  border-radius: 10px !important;
  overflow: hidden !important;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35) !important;
}

/* Playlists Cards: Liquid Glass Squircles */
.audio_pl_item2,
.audio_pl_item,
[class*="PlaylistItem"],
[class*="PlaylistCard"] {
  background: rgba(255, 255, 255, 0.04) !important;
  backdrop-filter: blur(25px) !important;
  -webkit-backdrop-filter: blur(25px) !important;
  border: 1px solid rgba(255, 255, 255, 0.09) !important;
  border-radius: 16px !important;
  padding: 10px !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.15), 0 6px 18px rgba(0, 0, 0, 0.35) !important;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

.audio_pl_item2:hover,
.audio_pl_item:hover,
[class*="PlaylistItem"]:hover,
[class*="PlaylistCard"]:hover {
  background: rgba(255, 255, 255, 0.09) !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
  transform: translateY(-3px) scale(1.01) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.35), 0 12px 28px rgba(0, 0, 0, 0.5) !important;
}

.audio_pl_item2 .audio_pl__cover,
.CatalogSection__items img {
  border-radius: 12px !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4) !important;
}

/* Musicians & Friends: Natural horizontal row without giant box envelopes */
.CatalogSection--artists .CatalogSection__items,
.CatalogSection--friends .CatalogSection__items,
[class*="artists"] .CatalogSection__items,
[class*="friends"] .CatalogSection__items,
.audio_artists_list {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 4px 0 !important;
}

.CatalogSection--artists .CatalogSection__items>div,
.CatalogSection--friends .CatalogSection__items>div,
[class*="artists"] .CatalogSection__items>div,
[class*="friends"] .CatalogSection__items>div,
.audio_artists_list>div {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 4px 8px !important;
}

/* Musicians & Friends Circular Glass Badges */
.CatalogSection--artists img,
.audio_artists_list img,
.CatalogSection--friends img {
  border-radius: 50% !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.15) !important;
  transition: transform 0.2s ease !important;
}

.CatalogSection--artists div:hover img,
.audio_artists_list div:hover img {
  transform: scale(1.05) !important;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5), 0 0 0 2px rgba(255, 255, 255, 0.3) !important;
}

/* Context Menus & Lyrics Modals */
.ui_actions_menu,
.box_layout,
.popup_box_container,
.audio_lyrics_wrap {
  background: rgba(24, 26, 36, 0.88) !important;
  backdrop-filter: blur(45px) saturate(200%) !important;
  -webkit-backdrop-filter: blur(45px) saturate(200%) !important;
  border: 1px solid rgba(255, 255, 255, 0.18) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.35), 0 20px 50px rgba(0, 0, 0, 0.7) !important;
  border-radius: 20px !important;
  color: #FFFFFF !important;
  z-index: 100000 !important;
}

.ui_actions_menu_item {
  color: #E2E4EB !important;
  border-radius: 10px !important;
  transition: background 0.15s ease !important;
}

.ui_actions_menu_item:hover {
  background: rgba(255, 255, 255, 0.12) !important;
  color: #FFFFFF !important;
}

/* Primary buttons inside VK */
.FlatButton--primary,
.Button--primary,
.vkuiButton--mode-primary,
button.FlatButton {
  background: rgba(255, 255, 255, 0.15) !important;
  color: #FFFFFF !important;
  border: 1px solid rgba(255, 255, 255, 0.2) !important;
  backdrop-filter: blur(20px) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.25) !important;
  border-radius: 12px !important;
}

.FlatButton--primary:hover,
.Button--primary:hover,
.vkuiButton--mode-primary:hover,
button.FlatButton:hover {
  background: rgba(255, 255, 255, 0.25) !important;
  border-color: rgba(255, 255, 255, 0.35) !important;
}


/* Liquid Glass Styling for VK Mix Buttons */
[data-testid="AudioStreamMix_TogglePlayingAction"] {
  background: rgba(255, 255, 255, 0.06) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 50% !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
  color: #FFFFFF !important;
  transition: all 0.18s ease !important;
  cursor: pointer !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  width: 48px !important;
  height: 48px !important;
}

[data-testid="AudioStreamMix_TogglePlayingAction"]:hover {
  background: rgba(255, 255, 255, 0.15) !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
  transform: scale(1.08) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.3) !important;
}

[data-testid="AudioStreamMix_OpenSettingsAction"] {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.1) 0%, rgba(20, 24, 38, 0.2) 100%) !important;
  backdrop-filter: blur(20px) saturate(180%) !important;
  -webkit-backdrop-filter: blur(20px) saturate(180%) !important;
  border: 1px solid rgba(255, 255, 255, 0.2) !important;
  border-radius: 14px !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.2), 0 4px 12px rgba(0, 0, 0, 0.3) !important;
  color: #FFFFFF !important;
  transition: all 0.2s ease !important;
  cursor: pointer !important;
}

[data-testid="AudioStreamMix_OpenSettingsAction"]:hover {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.15) 0%, rgba(20, 24, 38, 0.3) 100%) !important;
  border-color: rgba(255, 255, 255, 0.3) !important;
  transform: translateY(-1px) !important;
}

/* Authentic Apple iOS 18 "Liquid Glass" Modal Card */
.vkuiModalCardBase,
[class*="ModalCardBase"],
.vkuiModalCard,
[class*="ModalCard"]:not([class*="__overlay"]):not([class*="__container"]):not([class*="__content"]):not([class*="__header"]):not([class*="__actions"]),
.vkuiModalPage,
.vkuiModalPage__in-wrap,
.vkuiModalPage__in,
[class*="ModalPage__in"],
[class*="ModalPage"]:not([class*="__overlay"]):not([class*="__content"]):not([class*="__header"]):not([class*="__actions"]),
[class*="ModalBox"]:not([class*="InternalModalBox"]:has([class*="MusicLyrics"])),
[class*="InternalModalBox"]:not(:has([class*="MusicLyrics"])),
div[role="dialog"]:not(.vkuiPopoutWrapper):not(.vkuiModalRoot):not([class*="AudioLyrics"]),
.box_layout,
.popup_box_container,
[data-testid*="MusicAudio_Share"],
.share_box,
.audio_upload_box {
  background: rgba(22, 26, 38, 0.78) !important;
  background-color: rgba(22, 26, 38, 0.78) !important;
  backdrop-filter: blur(50px) saturate(220%) contrast(105%) !important;
  -webkit-backdrop-filter: blur(50px) saturate(220%) contrast(105%) !important;
  border: 1px solid rgba(255, 255, 255, 0.18) !important;
  border-radius: 26px !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.38),
    inset 0 -1px 1px rgba(0, 0, 0, 0.3),
    0 28px 80px rgba(0, 0, 0, 0.85),
    0 0 0 1px rgba(255, 255, 255, 0.08) !important;
  color: #FFFFFF !important;
  overflow: hidden !important;
  position: relative !important;
  z-index: 2000000 !important;
}

/* All internal structural wrappers inside modal card MUST be 100% transparent */
.vkuiModalCardBase__container,
.vkuiModalCardBase__header,
.vkuiModalCardBase__body,
.vkuiModalCardBase__actions,
[class*="ModalCardBase__container"],
[class*="ModalCardBase__header"],
[class*="ModalCardBase__body"],
[class*="ModalCardBase__actions"],
.vkuiModalPage__content,
[class*="ModalPage__content"],
.box_body,
.box_controls {
  background: transparent !important;
  background-color: transparent !important;
  box-shadow: none !important;
}

/* ==========================================================================
   Circular Glass Close Button & Crisp White Cross (General Modals)
   ========================================================================== */
.vkuiModalCardBase:not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) .vkuiModalCardBase__dismiss,
.vkuiModalCardBase:not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) .vkuiModalCardBase__dismiss button,
.vkuiModalCardBase:not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [class*="ModalDismissButton"],
[class*="ModalCardBase__dismiss"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *),
.vkuiModalDismissButton:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *),
[class*="ModalDismissButton"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *),
.vkuiModalPage:not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [class*="dismiss" i],
.share_box .box_x_button,
.audio_upload_box .box_x_button,
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button:has(svg.vkuiIcon--cancel_20),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button:has(svg.vkuiIcon--cancel_24),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button:has(svg[class*="cancel"]),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"]:has(svg.vkuiIcon--cancel_20),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"]:has(svg.vkuiIcon--cancel_24),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"]:has(svg[class*="cancel"]),
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button[aria-label*="акрыть" i],
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"][aria-label*="акрыть" i],
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button[aria-label*="тмена" i],
.box_x_button {
  position: absolute !important;
  top: 16px !important;
  right: 16px !important;
  width: 34px !important;
  height: 34px !important;
  min-width: 34px !important;
  min-height: 34px !important;
  border-radius: 50% !important;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.08) 100%) !important;
  background-color: rgba(255, 255, 255, 0.16) !important;
  backdrop-filter: blur(25px) saturate(190%) contrast(110%) !important;
  -webkit-backdrop-filter: blur(25px) saturate(190%) contrast(110%) !important;
  border: 1px solid rgba(255, 255, 255, 0.32) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.55),
    inset 0 -1px 1px rgba(0, 0, 0, 0.2),
    0 6px 18px rgba(0, 0, 0, 0.35) !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  cursor: pointer !important;
  padding: 0 !important;
  z-index: 1000 !important;
  outline: none !important;
  opacity: 1 !important;
  visibility: visible !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalCardBase__dismiss:hover,
.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalCardBase__dismiss button:hover,
.vkuiModalCardBase:not(#vk-unified-lyrics-card) [class*="ModalDismissButton"]:hover,
[class*="ModalCardBase__dismiss"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *):hover,
.vkuiModalDismissButton:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *):hover,
[class*="ModalDismissButton"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *):hover,
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button:has(svg[class*="cancel"]):hover,
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"]:has(svg[class*="cancel"]):hover,
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) button[aria-label*="акрыть" i]:hover,
div[role="dialog"]:not(#vk-unified-lyrics-card):not(:has([data-testid*="lyrics"])):not(:has([class*="MusicLyrics"])) [role="button"][aria-label*="акрыть" i]:hover,
.box_x_button:hover {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.32) 0%, rgba(255, 255, 255, 0.16) 100%) !important;
  background-color: rgba(255, 255, 255, 0.28) !important;
  border-color: rgba(255, 255, 255, 0.5) !important;
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.75),
    inset 0 -1px 1px rgba(0, 0, 0, 0.25),
    0 8px 24px rgba(0, 0, 0, 0.45) !important;
  transform: scale(1.08) !important;
}

/* Clear parent wrapper background only when button is nested inside a dismiss wrapper */
div:has(> .vkuiModalDismissButton),
div:has(> [class*="ModalDismissButton"]),
div:has(> button[aria-label*="акрыть" i]),
.vkuiModalCardBase__dismiss:has(button),
.vkuiModalCardBase__dismiss:has([role="button"]),
[class*="ModalCardBase__dismiss"]:has(button),
[class*="ModalCardBase__dismiss"]:has([role="button"]) {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

/* Playlist Modal: Shift More (•••) and Share (⤤) buttons left so circular close button doesn't overlap them */
.vkuiModalPage:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) :is(button, [role="button"], .vkuiInternalTappable, .vkuiTappable, [class*="Tappable"], .vkuiIconButton, [class*="IconButton"], .vkuiPanelHeaderButton, [class*="PanelHeaderButton"]):not(.audio_row *):not([class*="AudioRow"] *):not([class*="track"] *):not([class*="Track"] *):not(.ui_actions_menu *):not([class*="ActionSheet"] *):not([class*="ActionsMenu"] *):not([class*="Popover"] *):not([role="menu"] *):not([role="menuitem"] *):not(.vkuiCustomSelectDropdown *):is(:has(svg[class*="more" i]), :has(svg[class*="share" i])),
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) :is(button, [role="button"], .vkuiInternalTappable, .vkuiTappable, [class*="Tappable"], .vkuiIconButton, [class*="IconButton"], .vkuiPanelHeaderButton, [class*="PanelHeaderButton"]):not(.audio_row *):not([class*="AudioRow"] *):not([class*="track"] *):not([class*="Track"] *):not(.ui_actions_menu *):not([class*="ActionSheet"] *):not([class*="ActionsMenu"] *):not([class*="Popover"] *):not([role="menu"] *):not([role="menuitem"] *):not(.vkuiCustomSelectDropdown *):is(:has(svg[class*="more" i]), :has(svg[class*="share" i])) {
  position: relative !important;
  left: -50px !important;
  cursor: pointer !important;
  pointer-events: auto !important;
  z-index: 10 !important;
}

/* Ensure all icons and items inside popup menus / action sheets remain strictly unshifted, crisp, and visible */
.ui_actions_menu,
.ui_actions_menu *,
[class*="ActionSheet"],
[class*="ActionSheet"] *,
[class*="ActionsMenu"],
[class*="ActionsMenu"] *,
[class*="Popover"],
[class*="Popover"] *,
[role="menu"],
[role="menu"] *,
[role="menuitem"],
[role="menuitem"] * {
  left: auto;
  transform: none;
}

.ui_actions_menu svg,
[class*="ActionSheet"] svg,
[class*="ActionsMenu"] svg,
[class*="Popover"] svg,
[role="menu"] svg {
  position: static !important;
  left: 0 !important;
  right: auto !important;
  transform: none !important;
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
}


/* Force any SVG/path inside close button to be bright white and visible (General Modals) */
.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalCardBase__dismiss svg,
.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalDismissButton svg,
[class*="ModalCardBase__dismiss"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *) svg,
[class*="ModalDismissButton"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *) svg,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) button:has(svg[class*="cancel"]) svg,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) [role="button"]:has(svg[class*="cancel"]) svg,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) button[aria-label*="акрыть" i] svg,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) [role="button"][aria-label*="акрыть" i] svg,
.box_x_button svg,
.vk-custom-close-cross {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  stroke: #FFFFFF !important;
  opacity: 1 !important;
  visibility: visible !important;
  display: block !important;
  width: 14px !important;
  height: 14px !important;
}

.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalCardBase__dismiss svg *,
.vkuiModalCardBase:not(#vk-unified-lyrics-card) .vkuiModalDismissButton svg *,
[class*="ModalCardBase__dismiss"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *) svg *,
[class*="ModalDismissButton"]:not(#vk-unified-lyrics-card *):not([class*="MusicLyrics"] *):not([data-testid*="lyrics"] *) svg *,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) button:has(svg[class*="cancel"]) svg *,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) [role="button"]:has(svg[class*="cancel"]) svg *,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) button[aria-label*="акрыть" i] svg *,
div[role="dialog"]:not(#vk-unified-lyrics-card):not([class*="Lyrics"]):not(:has([data-testid*="lyrics"])) [role="button"][aria-label*="акрыть" i] svg *,
.box_x_button svg *,
.vk-custom-close-cross * {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  stroke: #FFFFFF !important;
  opacity: 1 !important;
  visibility: visible !important;
}

/* Fallback crisp white cross for empty buttons */
.box_x_button::after,
.vkuiModalCardBase__dismiss:empty::after,
.vkuiModalDismissButton:empty::after,
[class*="ModalDismissButton"]:empty::after {
  content: '✕' !important;
  position: absolute !important;
  top: 50% !important;
  left: 50% !important;
  transform: translate(-50%, -50%) !important;
  color: #FFFFFF !important;
  font-size: 14px !important;
  font-weight: 700 !important;
  line-height: 1 !important;
  pointer-events: none !important;
  display: block !important;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.5) !important;
}

/* ==========================================================================
   Universal Glass Inputs, Dropdowns, Textareas in all Modals
   ========================================================================== */
[role="dialog"] [class*="FormField"],
[role="dialog"] [class*="CustomSelect"],
[role="dialog"] [class*="SelectMimicry"],
.vkuiModalCardBase [class*="FormField"],
.vkuiModalCardBase [class*="CustomSelect"],
.vkuiModalCardBase [class*="SelectMimicry"],
.vkuiModalPage [class*="FormField"],
.vkuiModalPage [class*="CustomSelect"],
.vkuiModalPage [class*="SelectMimicry"],
.share_box .share_audio_link,
.share_box .share_link_input_wrap {
  background: rgba(255, 255, 255, 0.06) !important;
  background-color: rgba(255, 255, 255, 0.06) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 14px !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.12), 0 2px 8px rgba(0, 0, 0, 0.25) !important;
  color: #FFFFFF !important;
  font-size: 14px !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

/* Standalone inputs / textareas (if not wrapped in FormField) */
[role="dialog"] input:not([type="radio"]):not([type="checkbox"]):not([class*="FormField"] *),
[role="dialog"] textarea:not([class*="FormField"] *),
.vkuiModalCardBase input:not([type="radio"]):not([type="checkbox"]):not([class*="FormField"] *),
.vkuiModalCardBase textarea:not([class*="FormField"] *),
.share_box input[type="text"],
.share_box textarea,
.box_body input[type="text"],
.box_body textarea {
  background: rgba(255, 255, 255, 0.06) !important;
  background-color: rgba(255, 255, 255, 0.06) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 14px !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.12), 0 2px 8px rgba(0, 0, 0, 0.25) !important;
  color: #FFFFFF !important;
  padding: 10px 14px !important;
  font-size: 14px !important;
}

/* Glass Hover */
[role="dialog"] [class*="FormField"]:hover,
.vkuiModalCardBase [class*="FormField"]:hover,
.vkuiModalPage [class*="FormField"]:hover {
  background: rgba(255, 255, 255, 0.09) !important;
  border-color: rgba(255, 255, 255, 0.24) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.18), 0 4px 12px rgba(0, 0, 0, 0.3) !important;
}

/* Glass Focus (Apple Vibrant Blue Glow) */
[role="dialog"] [class*="FormField"]:focus-within,
.vkuiModalCardBase [class*="FormField"]:focus-within,
.vkuiModalPage [class*="FormField"]:focus-within {
  background: rgba(255, 255, 255, 0.1) !important;
  border-color: rgba(10, 132, 255, 0.8) !important;
  box-shadow: 0 0 0 3px rgba(10, 132, 255, 0.28), inset 0 1px 1px rgba(255, 255, 255, 0.22) !important;
  outline: none !important;
}

/* Clear grey/brown internal backgrounds that VK places inside FormField */
[role="dialog"] [class*="FormField__border"],
[role="dialog"] [class*="FormField"] [class*="border"],
[role="dialog"] [class*="Input__el"],
[role="dialog"] [class*="Textarea__el"],
[role="dialog"] [class*="Select__el"],
[role="dialog"] [class*="CustomSelect__input"],
[role="dialog"] [class*="CustomSelect__container"],
[role="dialog"] [class*="CustomSelectInput"],
[role="dialog"] [class*="SelectMimicry"],
[role="dialog"] [class*="FormField"] input,
[role="dialog"] [class*="FormField"] textarea,
.vkuiModalCardBase [class*="FormField__border"],
.vkuiModalCardBase [class*="FormField"] [class*="border"],
.vkuiModalCardBase [class*="FormField"] input,
.vkuiModalCardBase [class*="FormField"] textarea,
.vkuiModalPage [class*="FormField__border"] {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  color: #FFFFFF !important;
}

/* Typography & Placeholders inside fields */
[role="dialog"] input,
[role="dialog"] textarea,
[role="dialog"] [class*="title"],
[role="dialog"] [class*="placeholder"],
.vkuiModalCardBase input,
.vkuiModalCardBase textarea {
  color: #FFFFFF !important;
}

[role="dialog"] input::placeholder,
[role="dialog"] textarea::placeholder,
[role="dialog"] [class*="placeholder"] {
  color: #8E93A6 !important;
}

/* Icons inside input fields (Chevron down, Copy icon, Smiley face) */
[role="dialog"] [class*="FormField"] svg,
[role="dialog"] [class*="Input"] svg,
[role="dialog"] [class*="Textarea"] svg,
[role="dialog"] [class*="Select"] svg,
[role="dialog"] [class*="after"] svg,
[role="dialog"] [class*="Icon"] svg {
  color: rgba(255, 255, 255, 0.75) !important;
  fill: currentColor !important;
  transition: all 0.15s ease !important;
}

[role="dialog"] [class*="FormField"]:hover svg,
[role="dialog"] [class*="after"]:hover svg {
  color: #FFFFFF !important;
  transform: scale(1.05) !important;
}

/* CustomSelect Dropdown List */
.vkuiCustomSelectDropdown,
[class*="CustomSelectDropdown"],
[class*="CustomSelect__dropdown"],
div[class*="SelectDropdown"] {
  background: rgba(22, 26, 38, 0.94) !important;
  background-color: rgba(22, 26, 38, 0.94) !important;
  backdrop-filter: blur(40px) saturate(200%) !important;
  -webkit-backdrop-filter: blur(40px) saturate(200%) !important;
  border: 1px solid rgba(255, 255, 255, 0.18) !important;
  border-radius: 16px !important;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6) !important;
  color: #FFFFFF !important;
  overflow: hidden !important;
  z-index: 100020 !important;
}

.vkuiCustomSelectDropdown [class*="CustomSelectOption"],
[class*="CustomSelectDropdown"] [class*="Option"] {
  color: #FFFFFF !important;
  padding: 8px 12px !important;
  border-radius: 8px !important;
  transition: background 0.15s ease !important;
}

.vkuiCustomSelectDropdown [class*="CustomSelectOption"]:hover,
[class*="CustomSelectDropdown"] [class*="Option"]:hover {
  background: rgba(255, 255, 255, 0.12) !important;
}

/* ==========================================================================
   Primary Action Button ("Отправить")
   ========================================================================== */
[role="dialog"] [class*="actions"] button,
[role="dialog"] button[type="submit"],
[role="dialog"] .vkuiButton--mode-primary,
[role="dialog"] [class*="Button--mode-primary"],
[role="dialog"] [class*="Button--appearance-accent"],
.vkuiModalCardBase [class*="actions"] button,
.vkuiModalCardBase button[type="submit"],
.vkuiModalCardBase .vkuiButton--mode-primary,
.vkuiModalPage [class*="actions"] button,
.box_controls .FlatButton--primary,
.box_controls button.FlatButton:last-child {
  background: linear-gradient(180deg, #0A84FF 0%, #0071E3 100%) !important;
  background-color: #0A84FF !important;
  color: #FFFFFF !important;
  font-weight: 600 !important;
  font-size: 14px !important;
  border-radius: 12px !important;
  border: 1px solid rgba(255, 255, 255, 0.25) !important;
  box-shadow: 0 4px 16px rgba(10, 132, 255, 0.45), inset 0 1px 1px rgba(255, 255, 255, 0.35) !important;
  cursor: pointer !important;
  padding: 10px 24px !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
  opacity: 1 !important;
}

[role="dialog"] [class*="actions"] button:hover:not(:disabled):not([class*="disabled"]),
[role="dialog"] button[type="submit"]:hover:not(:disabled):not([class*="disabled"]),
[role="dialog"] .vkuiButton--mode-primary:hover:not(:disabled):not([class*="disabled"]),
[role="dialog"] [class*="Button--mode-primary"]:hover:not(:disabled):not([class*="disabled"]) {
  background: linear-gradient(180deg, #2491FF 0%, #0077ED 100%) !important;
  box-shadow: 0 6px 20px rgba(10, 132, 255, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.45) !important;
  transform: translateY(-1px) !important;
}

[role="dialog"] [class*="actions"] button:active:not(:disabled):not([class*="disabled"]),
[role="dialog"] button[type="submit"]:active:not(:disabled):not([class*="disabled"]) {
  transform: scale(0.98) translateY(0) !important;
}

/* Disabled State: Clean Glass Button instead of dull grey */
[role="dialog"]:not([data-vk-mix-modal]) [class*="actions"] button:disabled:not([data-vk-mix-apply]),
[role="dialog"]:not([data-vk-mix-modal]) [class*="actions"] button[class*="disabled"]:not([data-vk-mix-apply]),
[role="dialog"]:not([data-vk-mix-modal]) [class*="actions"] button[aria-disabled="true"]:not([data-vk-mix-apply]),
[role="dialog"]:not([data-vk-mix-modal]) button[type="submit"]:disabled:not([data-vk-mix-apply]),
[role="dialog"]:not([data-vk-mix-modal]) .vkuiButton--mode-primary.vkuiButton--disabled:not([data-vk-mix-apply]),
[role="dialog"]:not([data-vk-mix-modal]) [class*="Button--disabled"]:not([data-vk-mix-apply]),
.vkuiModalCardBase:not([data-vk-mix-modal]) button:disabled:not([data-vk-mix-apply]),
.vkuiModalCardBase:not([data-vk-mix-modal]) [class*="Button--disabled"]:not([data-vk-mix-apply]),
.vkuiModalCardBase:not([data-vk-mix-modal]) [aria-disabled="true"]:not([data-vk-mix-apply]) {
  background: rgba(255, 255, 255, 0.08) !important;
  background-color: rgba(255, 255, 255, 0.08) !important;
  color: rgba(255, 255, 255, 0.38) !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  box-shadow: none !important;
  cursor: not-allowed !important;
  transform: none !important;
  opacity: 0.65 !important;
}

/* Inner text inside vkuiButton */
[role="dialog"] [class*="Button__content"],
[role="dialog"] [class*="Button__in"],
.vkuiModalCardBase [class*="Button__content"],
.vkuiModalCardBase [class*="Button__in"] {
  color: inherit !important;
}

/* ==========================================================================
   Headers, Dividers, Radio Buttons
   ========================================================================== */
/* Main title in modal header */
[role="dialog"] [class*="ModalCardBase__header"],
[role="dialog"] [class*="ModalPageHeader"],
[role="dialog"] [class*="Header__content"],
.box_title_wrap,
.box_title {
  color: #FFFFFF !important;
  font-size: 17px !important;
  font-weight: 600 !important;
  letter-spacing: -0.2px !important;
}

/* Subheadings ("Ссылка на трек", "Ваше сообщение", etc.) */
[role="dialog"] [class*="Subhead"],
[role="dialog"] [class*="Header"],
[role="dialog"] [class*="caption"],
[role="dialog"] .vkuiSubhead,
[role="dialog"] .vkuiHeader,
[role="dialog"] h2,
[role="dialog"] h3,
[role="dialog"] h4 {
  color: #9AA0B8 !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  letter-spacing: -0.1px !important;
}

/* Dividers inside modal */
[role="dialog"] [class*="Separator"],
[role="dialog"] .vkuiSeparator,
[role="dialog"] [class*="Spacing"],
.box_title_wrap,
.box_controls_wrap,
.box_controls {
  border-color: rgba(255, 255, 255, 0.08) !important;
}

/* Radio Buttons ("В истории", "В личном сообщении") */
[role="dialog"] .vkuiRadio,
[role="dialog"] [class*="Radio"],
[role="dialog"] input[type="radio"] {
  accent-color: #0A84FF !important;
  cursor: pointer !important;
}

[role="dialog"] .vkuiRadio__title,
[role="dialog"] [class*="Radio__title"],
[role="dialog"] .vkuiRadio__content,
[role="dialog"] [class*="Radio__content"],
[role="dialog"] label:has(input[type="radio"]),
[role="dialog"] [class*="Radio"] label {
  color: #FFFFFF !important;
  font-size: 14px !important;
  font-weight: 500 !important;
  cursor: pointer !important;
}

/* ==========================================================================
   VK MIX ("Настроить VK Микс") - iOS 18 LIQUID GLASS MODAL, CHIPS & ACTIONS
   ========================================================================== */

/* 1. Modal Card & Floating Dialog */
[data-vk-mix-modal],
.vkuiModalCard:has([data-vk-mix-chip]),
.vkuiModalCard:has([data-vk-mix-apply]),
[role="dialog"]:has([data-vk-mix-chip]),
[role="dialog"]:has([data-vk-mix-apply]),
.vkuiModalCardBase:has([data-vk-mix-chip]),
[class*="ModalCard"]:has([data-vk-mix-chip]) {
  background: linear-gradient(145deg, rgba(28, 30, 42, 0.92) 0%, rgba(16, 18, 26, 0.96) 100%) !important;
  backdrop-filter: blur(40px) saturate(190%) !important;
  -webkit-backdrop-filter: blur(40px) saturate(190%) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 24px !important;
  box-shadow: 0 30px 70px rgba(0, 0, 0, 0.75), inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
  min-width: 440px !important;
  max-width: 500px !important;
  overflow: hidden !important;
}

[data-vk-mix-modal] .vkuiModalCardBase__container,
[data-vk-mix-modal] [class*="ModalCardBase__container"],
[data-vk-mix-modal] [class*="ModalCard__in"],
[data-vk-mix-modal] .vkuiModalPage__content {
  background: transparent !important;
  padding: 22px 24px !important;
}

/* 2. Modal Header Title & Dismiss */
[data-vk-mix-modal] [class*="ModalCardBase__header"],
[data-vk-mix-modal] [class*="Header__content"],
[data-vk-mix-modal] h2,
[data-vk-mix-modal] h3 {
  color: #FFFFFF !important;
  font-size: 15px !important;
  font-weight: 700 !important;
  letter-spacing: -0.2px !important;
}

[data-vk-mix-modal] [data-vk-mix-dismiss],
[data-vk-mix-modal] [class*="Dismiss"],
[data-vk-mix-modal] button[aria-label*="Закрыть" i],
[data-vk-mix-modal] button:has(svg[class*="dismiss"]),
[data-vk-mix-modal] button:has(svg[class*="cancel"]) {
  background: rgba(255, 255, 255, 0.1) !important;
  backdrop-filter: blur(12px) !important;
  -webkit-backdrop-filter: blur(12px) !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 50% !important;
  color: #FFFFFF !important;
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  min-height: 28px !important;
  max-width: 28px !important;
  max-height: 28px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3) !important;
}

[data-vk-mix-modal] [data-vk-mix-dismiss]:hover,
[data-vk-mix-modal] [class*="Dismiss"]:hover,
[data-vk-mix-modal] button[aria-label*="Закрыть" i]:hover {
  background: rgba(255, 255, 255, 0.22) !important;
  border-color: rgba(255, 255, 255, 0.32) !important;
  transform: scale(1.08) !important;
}

/* 3. Subheaders ("НАСТРОЕНИЕ", "УЗНАВАЕМОСТЬ", "ЯЗЫК") */
[data-vk-mix-modal] .vkuiHeader,
[data-vk-mix-modal] .vkuiSubhead,
[data-vk-mix-modal] [class*="Subhead"],
[data-vk-mix-modal] [class*="Header"],
[data-vk-mix-modal] [class*="caption"],
.vkuiModalPage .vkuiHeader,
.vkuiModalPage .vkuiSubhead,
[class*="ModalPage"] [class*="Header"] {
  color: rgba(255, 255, 255, 0.52) !important;
  font-size: 11px !important;
  font-weight: 700 !important;
  letter-spacing: 0.8px !important;
  text-transform: uppercase !important;
  margin-top: 14px !important;
  margin-bottom: 8px !important;
}

/* 4. Row 1: Horizontal Carousel & Sleek Compact Scroll Arrow Buttons */
[data-vk-mix-modal] .vkuiHorizontalScroll,
[data-vk-mix-modal] [class*="HorizontalScroll"] {
  position: relative !important;
  width: 100% !important;
  max-width: 100% !important;
  overflow: visible !important;
}

[data-vk-mix-modal] .vkuiHorizontalScroll__in,
[data-vk-mix-modal] [class*="HorizontalScroll__in"] {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: nowrap !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 4px 0 !important;
  overflow-x: auto !important;
  scrollbar-width: none !important;
}

[data-vk-mix-modal] .vkuiHorizontalScroll__in::-webkit-scrollbar {
  display: none !important;
}

[data-vk-mix-modal] .vkuiHorizontalScroll__in>* {
  flex: 0 0 auto !important;
  margin: 0 !important;
}

/* Scroll Arrow Wrapper & Button: Compact 28px Liquid-Glass Circles */
[data-vk-mix-modal] .vkuiHorizontalScroll__arrow,
[data-vk-mix-modal] .vkuiHorizontalScroll__arrow--right,
[data-vk-mix-modal] [class*="HorizontalScroll__arrow"],
[data-vk-mix-scroll-arrow-wrap] {
  position: absolute !important;
  right: 0 !important;
  top: 0 !important;
  bottom: 0 !important;
  width: 44px !important;
  height: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: flex-end !important;
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: none !important;
  background: linear-gradient(90deg, transparent 0%, rgba(22, 26, 38, 0.92) 100%) !important;
  z-index: 40 !important;
}

.vk-mix-scroll-arrow-right,
[data-vk-mix-scroll-arrow-btn],
[data-vk-mix-scroll-arrow],
[data-vk-mix-modal] [class*="HorizontalScrollArrow"],
[data-vk-mix-modal] [class*="ScrollArrow"],
[data-vk-mix-modal] .vkuiHorizontalScrollArrow,
[data-vk-mix-modal] .vkuiHorizontalScroll__arrow button,
[data-vk-mix-modal] [class*="HorizontalScroll__arrow"] button {
  position: absolute !important;
  right: 2px !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  min-height: 28px !important;
  max-width: 28px !important;
  max-height: 28px !important;
  border-radius: 50% !important;
  padding: 0 !important;
  margin: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  background: rgba(26, 30, 44, 0.95) !important;
  background-color: rgba(26, 30, 44, 0.95) !important;
  backdrop-filter: blur(14px) !important;
  -webkit-backdrop-filter: blur(14px) !important;
  border: 1px solid rgba(255, 255, 255, 0.3) !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.25) !important;
  color: #FFFFFF !important;
  cursor: pointer !important;
  z-index: 45 !important;
  pointer-events: auto !important;
  opacity: 1 !important;
  visibility: visible !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

.vk-mix-scroll-arrow-right:hover,
[data-vk-mix-scroll-arrow-btn]:hover,
[data-vk-mix-scroll-arrow]:hover,
[data-vk-mix-modal] [class*="HorizontalScrollArrow"]:hover,
[data-vk-mix-modal] .vkuiHorizontalScrollArrow:hover {
  background: rgba(45, 52, 75, 0.98) !important;
  background-color: rgba(45, 52, 75, 0.98) !important;
  border-color: rgba(255, 255, 255, 0.45) !important;
  transform: translateY(-50%) scale(1.1) !important;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.75), inset 0 1px 1.5px rgba(255, 255, 255, 0.4) !important;
}

.vk-mix-scroll-arrow-right:active,
[data-vk-mix-scroll-arrow-btn]:active {
  transform: translateY(-50%) scale(0.95) !important;
}

.vk-mix-scroll-arrow-right svg,
[data-vk-mix-scroll-arrow-btn] svg,
[data-vk-mix-scroll-arrow] svg,
[data-vk-mix-modal] [class*="HorizontalScrollArrow"] svg,
[data-vk-mix-modal] .vkuiHorizontalScrollArrow svg {
  width: 14px !important;
  height: 14px !important;
  color: #FFFFFF !important;
  stroke: #FFFFFF !important;
  fill: none !important;
  pointer-events: none !important;
}

/* 5. Rows 2 & 3: Symmetrical 3-Column Layout without Overlap (Arrows 2 & 3) */
[data-vk-mix-modal] [class*="ButtonGroup"],
[data-vk-mix-modal] [class*="SegmentedControl"],
[data-vk-mix-modal] [class*="ChipsSelect"]:not([class*="HorizontalScroll"]) {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: nowrap !important;
  align-items: stretch !important;
  width: 100% !important;
  box-sizing: border-box !important;
  gap: 8px !important;
  margin: 0 !important;
  padding: 0 !important;
}

[data-vk-mix-modal] [class*="ButtonGroup"]>*,
[data-vk-mix-modal] [class*="SegmentedControl"]>*,
[data-vk-mix-modal] [class*="ButtonGroup"] button,
[data-vk-mix-modal] [class*="SegmentedControl"] button {
  flex: 1 1 0px !important;
  min-width: 0 !important;
  max-width: 100% !important;
  margin: 0 !important;
  box-sizing: border-box !important;
  width: auto !important;
}

/* 6. Liquid Glass Category Pills - Proportional & Compact (Never Oversized) */
[data-vk-mix-chip],
[data-vk-mix-modal] .vkuiChip,
[data-vk-mix-modal] [class*="Chip"]:not([class*="__"]):not([class*="Group"]):not([class*="Select"]),
[data-vk-mix-modal] [class*="SegmentedControlItem"],
[data-vk-mix-modal] [class*="ButtonGroup"] button {
  height: 32px !important;
  min-height: 32px !important;
  max-height: 32px !important;
  padding: 0 12px !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  border-radius: 9px !important;
  box-sizing: border-box !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  text-align: center !important;
  white-space: nowrap !important;
  background: rgba(255, 255, 255, 0.08) !important;
  background-color: rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(12px) !important;
  -webkit-backdrop-filter: blur(12px) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  color: rgba(255, 255, 255, 0.88) !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2), inset 0 1px 1px rgba(255, 255, 255, 0.12) !important;
  cursor: pointer !important;
  transition: all 0.15s ease !important;
  user-select: none !important;
  margin: 0 !important;
}

/* Reset inner elements to prevent double padding or nested borders */
[data-vk-mix-chip] *,
[data-vk-mix-modal] [class*="ButtonGroup"] button * {
  padding: 0 !important;
  margin: 0 !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  text-overflow: ellipsis !important;
  overflow: hidden !important;
}

/* Category Pills - Hover State */
[data-vk-mix-chip]:hover,
[data-vk-mix-modal] .vkuiChip:hover,
[data-vk-mix-modal] [class*="Chip"]:not([class*="__"]):hover,
[data-vk-mix-modal] [class*="SegmentedControlItem"]:hover,
[data-vk-mix-modal] [class*="ButtonGroup"] button:hover {
  background: rgba(255, 255, 255, 0.16) !important;
  background-color: rgba(255, 255, 255, 0.16) !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
  color: #FFFFFF !important;
  transform: translateY(-1px) !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3), inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
}

/* Category Pills - Active / Pressed State */
[data-vk-mix-chip]:active,
[data-vk-mix-modal] .vkuiChip:active,
[data-vk-mix-modal] [class*="ButtonGroup"] button:active {
  transform: scale(0.97) !important;
}

/* Category Pills - Selected State (Exact Glow & Tone matching Shuffle Active Button) */
[data-vk-selected="true"],
[data-vk-mix-chip][data-vk-selected="true"],
[data-vk-mix-modal] [data-vk-selected="true"] {
  color: #5bb3ff !important;
  background: rgba(82, 169, 255, 0.22) !important;
  background-color: rgba(82, 169, 255, 0.22) !important;
  backdrop-filter: blur(14px) saturate(190%) !important;
  -webkit-backdrop-filter: blur(14px) saturate(190%) !important;
  border: 1.5px solid rgba(91, 179, 255, 0.75) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.4), inset 0 0 10px rgba(91, 179, 255, 0.35), 0 0 14px rgba(91, 179, 255, 0.55), 0 0 26px rgba(91, 179, 255, 0.25) !important;
  text-shadow: 0 0 8px rgba(91, 179, 255, 0.65) !important;
  font-weight: 600 !important;
  transform: translateY(-1px) !important;
}

[data-vk-selected="true"] *,
[data-vk-mix-chip][data-vk-selected="true"] *,
[data-vk-mix-modal] [data-vk-selected="true"] * {
  color: #5bb3ff !important;
  fill: #5bb3ff !important;
  text-shadow: 0 0 8px rgba(91, 179, 255, 0.65) !important;
}

[data-vk-selected="true"]:hover,
[data-vk-mix-chip][data-vk-selected="true"]:hover,
[data-vk-mix-modal] [data-vk-selected="true"]:hover {
  background: rgba(82, 169, 255, 0.3) !important;
  background-color: rgba(82, 169, 255, 0.3) !important;
  border-color: rgba(91, 179, 255, 0.9) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.5), inset 0 0 12px rgba(91, 179, 255, 0.45), 0 0 18px rgba(91, 179, 255, 0.7), 0 0 32px rgba(91, 179, 255, 0.35) !important;
  text-shadow: 0 0 10px rgba(91, 179, 255, 0.8) !important;
  transform: translateY(-1px) scale(1.02) !important;
}


/* 7. Action Buttons Container */
[data-vk-mix-modal] [class*="actions"],
[data-vk-mix-modal] [class*="ModalCardBase__actions"],
[data-vk-mix-modal] [class*="footer"] {
  display: flex !important;
  justify-content: flex-end !important;
  align-items: center !important;
  gap: 10px !important;
  margin-top: 20px !important;
  padding: 0 !important;
}

/* "Применить" - Liquid Glass Primary Action Button */
[data-vk-mix-apply],
[data-vk-mix-modal] [class*="actions"] button:last-child,
[data-vk-mix-modal] button[type="submit"],
.vkuiModalCard:has([data-vk-mix-chip]) [class*="actions"] button:last-child,
[role="dialog"]:has([data-vk-mix-chip]) [class*="actions"] button:last-child {
  height: 34px !important;
  min-height: 34px !important;
  max-height: 34px !important;
  padding: 0 20px !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  border-radius: 9px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  background: linear-gradient(135deg, rgba(10, 132, 255, 0.88) 0%, rgba(0, 113, 227, 0.94) 100%) !important;
  background-color: #0A84FF !important;
  backdrop-filter: blur(14px) !important;
  -webkit-backdrop-filter: blur(14px) !important;
  border: 1px solid rgba(255, 255, 255, 0.3) !important;
  color: #FFFFFF !important;
  box-shadow: 0 4px 16px rgba(10, 132, 255, 0.5), inset 0 1px 1px rgba(255, 255, 255, 0.35) !important;
  cursor: pointer !important;
  transition: all 0.15s ease !important;
  opacity: 1 !important;
}

[data-vk-mix-apply]:hover:not(:disabled),
[data-vk-mix-modal] [class*="actions"] button:last-child:hover:not(:disabled),
[data-vk-mix-modal] button[type="submit"]:hover:not(:disabled) {
  background: linear-gradient(135deg, rgba(36, 145, 255, 0.98) 0%, rgba(10, 132, 255, 1) 100%) !important;
  box-shadow: 0 6px 20px rgba(10, 132, 255, 0.65), inset 0 1px 1px rgba(255, 255, 255, 0.45) !important;
  transform: translateY(-1px) !important;
}

[data-vk-mix-apply]:active:not(:disabled),
[data-vk-mix-modal] [class*="actions"] button:last-child:active:not(:disabled) {
  transform: scale(0.97) !important;
}

/* "Применить" - Inactive / Disabled frosted glass state (never dull grey) */
[data-vk-mix-apply]:disabled,
[data-vk-mix-apply][class*="disabled"],
[data-vk-mix-apply][aria-disabled="true"],
[data-vk-mix-modal] [class*="actions"] button:last-child:disabled,
[data-vk-mix-modal] [class*="actions"] button:last-child[class*="disabled"],
[data-vk-mix-modal] [class*="actions"] button:last-child[aria-disabled="true"],
[data-vk-mix-modal] button[type="submit"]:disabled {
  background: linear-gradient(135deg, rgba(10, 132, 255, 0.35) 0%, rgba(0, 102, 220, 0.38) 100%) !important;
  background-color: rgba(10, 132, 255, 0.35) !important;
  backdrop-filter: blur(12px) !important;
  -webkit-backdrop-filter: blur(12px) !important;
  border: 1px solid rgba(255, 255, 255, 0.2) !important;
  color: rgba(255, 255, 255, 0.85) !important;
  box-shadow: 0 3px 12px rgba(10, 132, 255, 0.25), inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
  opacity: 0.9 !important;
  cursor: pointer !important;
  transform: none !important;
}

/* "Сбросить" - Liquid Glass Reset Button */
[data-vk-mix-reset],
[data-vk-mix-modal] [class*="actions"] button:first-child:not(:last-child),
.vkuiModalCard:has([data-vk-mix-chip]) [class*="actions"] button:first-child:not(:last-child) {
  height: 34px !important;
  min-height: 34px !important;
  max-height: 34px !important;
  padding: 0 16px !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  border-radius: 9px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  background: rgba(255, 255, 255, 0.08) !important;
  background-color: rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(12px) !important;
  -webkit-backdrop-filter: blur(12px) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  color: rgba(255, 255, 255, 0.82) !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.1) !important;
  cursor: pointer !important;
  transition: all 0.15s ease !important;
}

[data-vk-mix-reset]:hover,
[data-vk-mix-modal] [class*="actions"] button:first-child:not(:last-child):hover {
  background: rgba(255, 255, 255, 0.15) !important;
  background-color: rgba(255, 255, 255, 0.15) !important;
  border-color: rgba(255, 255, 255, 0.25) !important;
  color: #FFFFFF !important;
  transform: translateY(-1px) !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25), inset 0 1px 1px rgba(255, 255, 255, 0.18) !important;
}

/* ==========================================================================
   UNIFIED iOS 18 "LIQUID GLASS" LYRICS MODAL
   Unified Apple Control Center Frosted Glass Card Architecture:
   - Single common container wrapping header, scrollable lyrics & player dock
   - backdrop-filter: blur(40px) saturate(190%)
   - background: rgba(26, 28, 38, 0.75)
   - border: 1px solid rgba(255, 255, 255, 0.13)
   - border-radius: 28px
   - box-shadow: 0 25px 60px rgba(0, 0, 0, 0.65), inset 0 1px 1px rgba(255, 255, 255, 0.2)
   - Translucent internal accents: rgba(255, 255, 255, 0.08)
   ========================================================================== */

/* 1. Fullscreen Backdrop: Soft, light blurred dimming (NOT pitch black!) */
[class*="vkit-saxXpp"]:has([role="dialog"]),
[class*="vkit-saxXpp"]:has([class*="ModalBox"]),
[class*="vkit-saxXpp"]:has([class*="ModalCard"]),
[class*="vkit-saxXpp"]:has([class*="MusicLyrics"]),
.AudioLyricsLayer,
[class*="AudioLyricsLayer"]:not([class*="__"]),
[class*="AudioLyrics_layer"]:not([class*="__"]) {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  background: rgba(0, 0, 0, 0.28) !important;
  backdrop-filter: blur(8px) saturate(130%) !important;
  -webkit-backdrop-filter: blur(8px) saturate(130%) !important;
  z-index: 2000000 !important;
  pointer-events: auto !important;
  overflow: hidden !important;
}

/* Background masks */
.AudioLyricsLayer__mask,
.AudioLyricsLayer__backdrop,
[class*="AudioLyricsLayer__mask"],
[class*="AudioLyricsLayer__backdrop"],
[class*="LyricsLayer__mask"],
[class*="LyricsLayer__backdrop"] {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  background: transparent !important;
  z-index: 1 !important;
  pointer-events: auto !important;
  cursor: pointer !important;
}

#vk-unified-lyrics-backdrop {
  display: none !important;
  pointer-events: none !important;
  visibility: hidden !important;
  width: 0 !important;
  height: 0 !important;
}

/* ALL intermediate wrappers between fullscreen root and the card must be completely transparent */
[class*="vkit-saxXpp"] [class*="GQbrtG"],
[class*="vkit-saxXpp"] [class*="wVxNKr"],
[class*="vkit-saxXpp"] [class*="ZbJt7Z"],
.GQbrtG,
.wVxNKr {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 100% !important;
  height: 100% !important;
}

/* 2. The Unified Glassmorphism Card (iOS 18 Liquid Glass matching reference) */
[data-testid="audio-lyrics-modal"],
.vkitInternalModalBox:has([data-testid="audio_lyrics_player"]),
.vkitInternalModalBox:has([data-testid*="lyrics"]),
.vkitInternalModalBox:has([data-testid="audio-lyrics-header-title"]),
.vkitInternalModalBox:has([class*="MusicLyrics"]),
.vkitInternalModalBox:has([class*="MusicLyricsLayout"]),
.vkitInternalModalBox:has([class*="MusicLyricsPlayer"]),
.vkitInternalModalBox:has([class*="lyrics" i]),
[class*="vkitInternalModalBox"]:has([class*="MusicLyrics"]),
[class*="vkitInternalModalBox"]:has([data-testid*="lyrics"]),
#vk-unified-lyrics-card,
[data-testid="audio-lyrics-modal"],
.AudioLyricsLayer__in,
.AudioLyricsLayer__container,
.AudioLyricsLayer__content_wrap,
.AudioLyricsModal__in,
.AudioLyricsModal__container,
.audio_lyrics_wrap,
.audio_lyrics_container,
.AudioLyrics:not([class*="__"]):not([class*="Layer"]),
.AudioLyricsModal:not([class*="__"]) {
  width: 490px !important;
  max-width: 90vw !important;
  height: 640px !important;
  max-height: 85vh !important;
  min-height: 480px !important;
  position: fixed !important;
  top: 50% !important;
  left: 50% !important;
  transform: translate(-50%, -50%) !important;
  margin: 0 !important;
  background: linear-gradient(180deg, rgba(20, 23, 34, 0.84) 0%, rgba(14, 16, 25, 0.90) 100%) !important;
  background-color: rgba(16, 18, 28, 0.86) !important;
  backdrop-filter: blur(50px) saturate(210%) contrast(105%) !important;
  -webkit-backdrop-filter: blur(50px) saturate(210%) contrast(105%) !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 28px !important;
  box-shadow: 0 25px 60px rgba(0, 0, 0, 0.55), inset 0 1px 1.5px rgba(255, 255, 255, 0.28) !important;
  display: flex !important;
  flex-direction: column !important;
  justify-content: space-between !important;
  overflow: hidden !important;
  box-sizing: border-box !important;
  z-index: 2000005 !important;
  padding: 0 !important;
  padding-bottom: 0 !important;
  pointer-events: auto !important;
  transition: opacity 0.15s ease-out !important;
  animation: none !important;
}

/* Transparent containers inside lyrics modal so glass shines through */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="content" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="lines" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="dM1sje"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="styles__content"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) ul,
.vkitInternalModalBox:has([class*="MusicLyrics"]) li:not(#vk-lyrics-dock),
.vkuiModalCardBase__container,
.vkuiModalCardBase__content,
.vkuiModalCardBase__body,
.vkuiModalCardBase__header,
.vkuiModalCardBase__actions,
[class*="ModalCardBase__container"],
[class*="ModalCardBase__content"],
[class*="ModalCardBase__body"],
[class*="ModalPage__content"],
[class*="ModalPageHeader"],
#vk-unified-lyrics-card>div:not([class*="Player"]):not([class*="player"]):not(.audio_lyrics_player):not(#vk-lyrics-dock):not([data-testid*="close"]):not(#vk-lyrics-close-btn):not([class*="YSXSSx"]),
.AudioLyricsLayer__in>div:not([class*="Player"]):not([class*="player"]):not(.audio_lyrics_player):not(#vk-lyrics-dock):not([data-testid*="close"]):not(#vk-lyrics-close-btn):not([class*="YSXSSx"]),
.audio_lyrics_wrap>div:not([class*="Player"]):not([class*="player"]):not(.audio_lyrics_player):not(#vk-lyrics-dock):not([data-testid*="close"]):not(#vk-lyrics-close-btn):not([class*="YSXSSx"]) {
  background: transparent !important;
  background-color: transparent !important;
  box-shadow: none !important;
  border: none !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"],
.vkitInternalModalBox:has([data-testid="audio_lyrics_player"]),
[data-testid="audio-lyrics-modal"] {
  display: flex !important;
  flex-direction: column !important;
  justify-content: space-between !important;
  height: 100% !important;
  width: 100% !important;
  background: transparent !important;
}

/* Form inputs & textareas inside Modals (Share, Edit, etc.) */
.vkuiModalCardBase input[type="text"],
.vkuiModalCardBase textarea,
.vkuiModalCardBase .vkuiCustomSelect,
.vkuiModalCardBase .vkuiFormField,
.vkuiModalCardBase .vkuiInput,
.vkuiModalCardBase .vkuiTextarea,
[class*="ModalCardBase"] input,
[class*="ModalCardBase"] textarea,
[class*="ModalCardBase"] [class*="FormField"] {
  background: rgba(255, 255, 255, 0.07) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 12px !important;
  color: #FFFFFF !important;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.25) !important;
}

.vkuiModalCardBase button[type="submit"],
.vkuiModalCardBase .vkuiButton--mode-primary,
[class*="ModalCardBase"] button[type="submit"],
[class*="ModalCardBase"] .vkuiButton--mode-primary {
  background: rgba(255, 255, 255, 0.18) !important;
  border: 1px solid rgba(255, 255, 255, 0.25) !important;
  backdrop-filter: blur(15px) !important;
  color: #FFFFFF !important;
  border-radius: 12px !important;
  transition: all 0.2s ease !important;
}

.vkuiModalCardBase button[type="submit"]:hover,
.vkuiModalCardBase .vkuiButton--mode-primary:hover,
[class*="ModalCardBase"] button[type="submit"]:hover,
[class*="ModalCardBase"] .vkuiButton--mode-primary:hover {
  background: rgba(255, 255, 255, 0.28) !important;
  border-color: rgba(255, 255, 255, 0.38) !important;
}

/* ==========================================================================
   LYRICS MODAL: HEADER, CLOSE BUTTON & ARTIST TAGS
   ========================================================================== */
.vkitInternalModalBox:has([class*="MusicLyrics"]) header,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"]>div:first-child,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="header" i],
[class*="AudioLyrics"] [class*="Header"],
[class*="AudioLyricsModal"] [class*="Header"],
[class*="Lyrics"] [class*="Header"],
[class*="AudioLyrics_header"],
[class*="AudioLyrics__header"],
.audio_lyrics_header,
.audio_lyrics_title_wrap,
#vk-unified-lyrics-card .audio_lyrics_header {
  position: relative !important;
  margin: 0 !important;
  padding: 20px 64px 12px 22px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 14px !important;
  width: 100% !important;
  box-sizing: border-box !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  flex-shrink: 0 !important;
}

/* Cover art in lyrics header */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="vkitInternalImage"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) img[class*="EKdd32"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"]>div:first-child img,
.audio_lyrics_header img,
[class*="AudioLyrics__header"] img {
  width: 52px !important;
  height: 52px !important;
  min-width: 52px !important;
  min-height: 52px !important;
  border-radius: 12px !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important;
  object-fit: cover !important;
  margin: 0 !important;
}

/* Title and explicit badge */
.vkitInternalModalBox:has([class*="MusicLyrics"]) h2,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="vkit-ewZ0L2"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] h2,
[class*="MusicLyricsLayout"] h2,
[class*="AudioLyrics"] [class*="Title"],
[class*="Lyrics_title"],
.audio_lyrics_header .title,
[class*="AudioLyrics__title"] {
  color: #FFFFFF !important;
  font-size: 15px !important;
  font-weight: 700 !important;
  letter-spacing: -0.2px !important;
  margin: 0 !important;
  padding: 0 !important;
  line-height: 1.3 !important;
}

/* Explicit badge */
.vkitInternalModalBox:has([class*="MusicLyrics"]) svg.vkuiIcon--error_circle_fill_gray_12,
[class*="MusicLyrics"] svg.vkuiIcon--error_circle_fill_gray_12 {
  opacity: 0.8 !important;
  vertical-align: middle !important;
  margin-left: 4px !important;
}

/* Artist tag pills in header (matching iOS reference image) */
.vkitInternalModalBox:has([class*="MusicLyrics"]) a[class*="vkit-b0dQw7"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] a,
[class*="MusicLyricsLayout"] a,
[class*="AudioLyrics"] [class*="Artist"] a,
[class*="AudioLyrics"] [class*="artist"] a,
[class*="AudioLyrics"] [class*="Authors"] a,
[class*="Lyrics_artist"] a,
[class*="AudioLyrics__header"] a {
  display: inline-flex !important;
  align-items: center !important;
  background: rgba(255, 255, 255, 0.12) !important;
  border: 1px solid rgba(255, 255, 255, 0.08) !important;
  border-radius: 10px !important;
  padding: 2px 8px !important;
  font-size: 11.5px !important;
  font-weight: 500 !important;
  color: rgba(255, 255, 255, 0.78) !important;
  margin-right: 5px !important;
  margin-top: 4px !important;
  text-decoration: none !important;
  transition: all 0.2s ease !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) a[class*="vkit-b0dQw7"]:hover,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] a:hover,
[class*="MusicLyricsLayout"] a:hover {
  background: rgba(255, 255, 255, 0.2) !important;
  color: #FFFFFF !important;
}

/* Circular Close Button (X) pinned to top-right corner of lyrics modal */
#vk-unified-lyrics-card #vk-lyrics-close-btn,
#vk-unified-lyrics-card [class*="YSXSSx"],
#vk-unified-lyrics-card [data-testid="lyrics_modal_close_button"],
.vkitInternalModalBox:has([data-testid*="lyrics"]) [class*="YSXSSx"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="YSXSSx"],
.vkitInternalModalBox #vk-lyrics-close-btn,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"],
[data-testid="audio-lyrics-modal"] [data-testid="lyrics_modal_close_button"],
[data-testid="audio-lyrics-modal"] #vk-lyrics-close-btn,
[data-testid="lyrics_modal_close_button"],
#vk-lyrics-close-btn {
  position: absolute !important;
  top: 18px !important;
  right: 18px !important;
  width: 36px !important;
  height: 36px !important;
  min-width: 36px !important;
  min-height: 36px !important;
  border-radius: 50% !important;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.08) 100%) !important;
  background-color: rgba(255, 255, 255, 0.16) !important;
  backdrop-filter: blur(25px) saturate(190%) contrast(110%) !important;
  -webkit-backdrop-filter: blur(25px) saturate(190%) contrast(110%) !important;
  border: 1px solid rgba(255, 255, 255, 0.32) !important;
  box-shadow: inset 0 1px 1.5px rgba(255, 255, 255, 0.55),
    inset 0 -1px 1px rgba(0, 0, 0, 0.2),
    0 8px 20px rgba(0, 0, 0, 0.35) !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  cursor: pointer !important;
  pointer-events: auto !important;
  padding: 0 !important;
  margin: 0 !important;
  z-index: 100010 !important;
  visibility: visible !important;
  opacity: 1 !important;
  transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease !important;
}

#vk-unified-lyrics-card #vk-lyrics-close-btn:hover,
#vk-unified-lyrics-card [class*="YSXSSx"]:hover,
#vk-unified-lyrics-card [data-testid="lyrics_modal_close_button"]:hover,
.vkitInternalModalBox:has([data-testid*="lyrics"]) [class*="YSXSSx"]:hover,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="YSXSSx"]:hover,
.vkitInternalModalBox #vk-lyrics-close-btn:hover,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"]:hover,
[data-testid="audio-lyrics-modal"] [data-testid="lyrics_modal_close_button"]:hover,
[data-testid="lyrics_modal_close_button"]:hover,
#vk-lyrics-close-btn:hover {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.32) 0%, rgba(255, 255, 255, 0.16) 100%) !important;
  background-color: rgba(255, 255, 255, 0.28) !important;
  border-color: rgba(255, 255, 255, 0.5) !important;
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.75),
    inset 0 -1px 1px rgba(0, 0, 0, 0.25),
    0 10px 24px rgba(0, 0, 0, 0.45) !important;
  transform: scale(1.08) !important;
}

/* Remove any pseudo-elements on the close button that could tint it dark */
#vk-unified-lyrics-card #vk-lyrics-close-btn::before,
#vk-unified-lyrics-card #vk-lyrics-close-btn::after,
#vk-unified-lyrics-card [class*="YSXSSx"]::before,
#vk-unified-lyrics-card [class*="YSXSSx"]::after,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"]::before,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"]::after,
[data-testid="lyrics_modal_close_button"]::before,
[data-testid="lyrics_modal_close_button"]::after {
  display: none !important;
  content: none !important;
  background: transparent !important;
}

#vk-unified-lyrics-card #vk-lyrics-close-btn svg,
#vk-unified-lyrics-card [class*="YSXSSx"] svg,
.vkitInternalModalBox:has([data-testid*="lyrics"]) [class*="YSXSSx"] svg,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="YSXSSx"] svg,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"] svg,
[data-testid="audio-lyrics-modal"] [data-testid="lyrics_modal_close_button"] svg,
.vkitInternalModalBox #vk-lyrics-close-btn svg,
#vk-lyrics-close-btn svg,
.vk-lyrics-custom-cross {
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  stroke: #FFFFFF !important;
  width: 16px !important;
  height: 16px !important;
  opacity: 1 !important;
  display: block !important;
}

#vk-unified-lyrics-card #vk-lyrics-close-btn svg *,
#vk-unified-lyrics-card [class*="YSXSSx"] svg *,
.vkitInternalModalBox:has([data-testid*="lyrics"]) [class*="YSXSSx"] svg *,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="YSXSSx"] svg *,
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"] svg *,
[data-testid="audio-lyrics-modal"] [data-testid="lyrics_modal_close_button"] svg *,
.vkitInternalModalBox #vk-lyrics-close-btn svg *,
#vk-lyrics-close-btn svg *,
.vk-lyrics-custom-cross * {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  stroke: #FFFFFF !important;
  opacity: 1 !important;
}

/* Hide screen-reader text inside lyrics close button */
[data-testid="audio-lyrics-modal"] [class*="YSXSSx"] span,
[data-testid="lyrics_modal_close_button"] span {
  display: none !important;
}

/* ==========================================================================
   LYRICS MODAL: SCROLLABLE TEXT LINES
   ========================================================================== */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout__content"],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="lines" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="lyrics_text" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="content" i]>div[class*="content"],
[class*="MusicLyricsLayout__content"],
[class*="AudioLyrics"] [class*="Content"],
[class*="AudioLyrics"] [class*="content"],
[class*="AudioLyrics"] [class*="Body"],
[class*="AudioLyrics"] [class*="body"],
[class*="AudioLyrics"] [class*="Text"],
[class*="AudioLyrics"] [class*="text"],
[class*="Lyrics"] [class*="Content"],
.vkitInternalModalBox [class*="styles__content"],
#vk-unified-lyrics-card [class*="styles__content"],
[data-testid="audio-lyrics-modal"] [class*="styles__content"],
[class*="styles__content--"],
[class*="MusicLyricsLayout__content"],
[class*="Lyrics"] [class*="content"],
[class*="AudioLyrics__text"],
[class*="AudioLyrics_text"],
.audio_lyrics_content,
.audio_lyrics_text {
  position: relative !important;
  top: auto !important;
  left: auto !important;
  flex: 1 1 auto !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  padding: 12px 24px 84px 24px !important;
  margin: 0 !important;
  margin-bottom: 0 !important;
  box-sizing: border-box !important;
  width: 100% !important;
  height: auto !important;
  min-height: 0 !important;
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  text-align: left !important;
  scrollbar-width: thin !important;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout__content"]::-webkit-scrollbar,
[class*="MusicLyricsLayout__content"]::-webkit-scrollbar {
  width: 5px !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout__content"]::-webkit-scrollbar-track,
[class*="MusicLyricsLayout__content"]::-webkit-scrollbar-track {
  background: transparent !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout__content"]::-webkit-scrollbar-thumb,
[class*="MusicLyricsLayout__content"]::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.18) !important;
  border-radius: 4px !important;
}

/* Inactive lyrics text lines (matching reference image) */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] p:not([class*="active" i]):not([class*="current" i]),
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"] p:not([class*="active" i]):not([class*="current" i]),
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] span:not([class*="active" i]):not([class*="current" i]):not([class*="vkit"]):not([class*="pill"]):not([class*="tag"]):not([class*="badge"]),
[class*="MusicLyricsLayout"] p:not([class*="active" i]):not([class*="current" i]),
[class*="MusicLyricsLayout"] span:not([class*="active" i]):not([class*="current" i]):not([class*="vkit"]):not([class*="pill"]):not([class*="tag"]):not([class*="badge"]),
[class*="Lyrics_line"],
[class*="AudioLyrics_line"],
[class*="AudioLyricsText_line"],
.audio_lyrics_line {
  color: rgba(255, 255, 255, 0.52) !important;
  font-size: 17.5px !important;
  line-height: 1.45 !important;
  font-weight: 600 !important;
  margin: 14px 0 !important;
  margin-bottom: 14px !important;
  transition: color 0.25s ease !important;
  text-align: left !important;
  cursor: pointer !important;
  opacity: 1 !important;
}

.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyrics"] p:not([class*="active" i]):hover,
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="MusicLyricsLayout"] p:not([class*="active" i]):hover,
[class*="MusicLyricsLayout"] p:not([class*="active" i]):hover,
[class*="Lyrics_line"]:hover,
.audio_lyrics_line:hover {
  color: rgba(255, 255, 255, 0.85) !important;
}

/* Active current lyrics text line (bold pure white matching reference image) */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="active" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="current" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="highlight" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) p[class*="active" i],
.vkitInternalModalBox:has([class*="MusicLyrics"]) span[class*="active" i],
[class*="MusicLyrics"] [class*="active" i],
[class*="MusicLyrics"] [class*="current" i],
[class*="MusicLyricsLayout"] [class*="active" i],
[class*="MusicLyricsLayout"] [class*="current" i],
[class*="Lyrics_line--active"],
[class*="Lyrics_line--current"],
[class*="AudioLyrics_line--active"],
[class*="AudioLyrics_line--current"],
.audio_lyrics_line.current {
  color: #FFFFFF !important;
  font-size: 21px !important;
  line-height: 1.35 !important;
  font-weight: 700 !important;
  letter-spacing: -0.2px !important;
  text-shadow: 0 2px 14px rgba(255, 255, 255, 0.25) !important;
  margin: 16px 0 !important;
  margin-bottom: 16px !important;
  opacity: 1 !important;
}

/* Empty state / placeholder ("У этого трека пока нет текста") */
.vkitInternalModalBox:has([class*="MusicLyrics"]) [class*="Empty"],
[class*="MusicLyrics"] [class*="empty" i],
[class*="AudioLyrics"] [class*="Empty"],
[class*="AudioLyricsModal"] [class*="Empty"],
[class*="Lyrics_empty"],
[class*="AudioLyrics__empty"],
.vkuiPlaceholder {
  color: rgba(255, 255, 255, 0.7) !important;
  font-size: 15px !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: center !important;
  height: 100% !important;
  min-height: 180px !important;
  background: transparent !important;
}

/* ==========================================================================
   LYRICS MODAL: INTEGRATED BOTTOM PLAYBACK CONTROL DOCK
   Translucent floating pill island inside the bottom of the card
   ========================================================================== */
[data-testid="audio_lyrics_player"],
.audio_lyrics_player,
#vk-unified-lyrics-card [data-testid="audio_lyrics_player"] {
  background: transparent !important;
  background-color: transparent !important;
  position: absolute !important;
  bottom: 0 !important;
  left: 0 !important;
  right: 0 !important;
  margin: 0 !important;
  padding: 0 16px 16px 16px !important;
  width: 100% !important;
  box-sizing: border-box !important;
  flex-shrink: 0 !important;
  border: none !important;
  box-shadow: none !important;
  z-index: 10 !important;
  pointer-events: auto !important;
}

[data-testid="audio_lyrics_player"] li,
[data-testid="audio_lyrics_player"] li>div {
  background: transparent !important;
  background-color: transparent !important;
  padding: 0 !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  margin: 0 !important;
  width: 100% !important;
  border: none !important;
  box-shadow: none !important;
  list-style: none !important;
}

/* The actual floating pill island */
#vk-lyrics-dock,
[data-testid="audio_lyrics_player"] .C8aBd2,
.audio_lyrics_player .C8aBd2 {
  background: rgba(255, 255, 255, 0.08) !important;
  background-color: rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 22px !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.16), 0 6px 18px rgba(0, 0, 0, 0.25) !important;
  width: 100% !important;
  height: 60px !important;
  min-height: 60px !important;
  max-height: 60px !important;
  padding: 0 16px !important;
  margin: 0 !important;
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 12px !important;
  box-sizing: border-box !important;
  flex-shrink: 0 !important;
}

/* Hide VK's empty spacer gap */
[data-testid="audio_lyrics_player"] [class*="vkit-S4nqJ8"] {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
}

/* 1. Track Progress Bar (Scrubber Line) on Left */
[data-testid="audio_lyrics_progress_bar"] {
  flex: 1 1 auto !important;
  width: auto !important;
  min-width: 130px !important;
  height: 28px !important;
  display: flex !important;
  align-items: center !important;
  position: relative !important;
  cursor: pointer !important;
  margin: 0 !important;
  padding: 0 !important;
}

[data-testid="audio_lyrics_progress_bar"] [class*="vkit-VPuXG4"] {
  position: absolute !important;
  left: 0 !important;
  right: 0 !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
  width: 100% !important;
  height: 4px !important;
  border-radius: 2px !important;
  overflow: hidden !important;
  transition: height 0.15s ease !important;
}

[data-testid="audio_lyrics_progress_bar"]:hover [class*="vkit-VPuXG4"] {
  height: 6px !important;
}

/* Ensure role="slider" has full 100% height inside the 4px track wrapper */
[data-testid="audio_lyrics_progress_bar"] [role="slider"],
[data-testid="audio_lyrics_progress_bar"] [class*="vkit-yeJH45"] {
  position: absolute !important;
  left: 0 !important;
  top: 0 !important;
  width: 100% !important;
  height: 100% !important;
  display: block !important;
}

/* Gray background rail */
[data-testid="audio_lyrics_progress_bar"] [class*="vkit-VPuXG4"]:first-child [class*="vkit-jsKPUN"],
[data-testid="audio_lyrics_progress_bar"] [class*="1mNpRo"],
[data-testid="audio_lyrics_progress_bar"] [class*="S6LppA"] {
  background: rgba(255, 255, 255, 0.22) !important;
  background-color: rgba(255, 255, 255, 0.22) !important;
  width: 100% !important;
  height: 100% !important;
  border-radius: 2px !important;
}

/* Solid white filled progress line */
[data-testid="audio_lyrics_progress_bar"] [class*="ss1XxS"],
#vk-lyrics-progress-fill {
  background: #FFFFFF !important;
  background-color: #FFFFFF !important;
  height: 100% !important;
  border-radius: 2px !important;
  box-shadow: 0 0 6px rgba(255, 255, 255, 0.5) !important;
  z-index: 2 !important;
}

/* Hide secondary buffer slider */
[data-testid="audio_lyrics_progress_bar"] [class*="Zeb8Jf"] {
  display: none !important;
}

/* 2. Time Badge Capsule (0:25) */
[data-testid="audio_lyrics_progress_time"],
[class*="MusicLyricsPlayer__timeWrapper"] {
  flex: 0 0 auto !important;
  width: auto !important;
  display: flex !important;
  align-items: center !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 0 !important;
  margin: 0 !important;
}

#vk-lyrics-time-pill,
[data-testid="audio_lyrics_progress_time"] h4,
[class*="MusicLyricsPlayer__timeWrapper"] h4 {
  background: rgba(255, 255, 255, 0.09) !important;
  background-color: rgba(255, 255, 255, 0.09) !important;
  border: 1.5px solid rgba(255, 255, 255, 0.18) !important;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.2) !important;
  border-radius: 14px !important;
  padding: 3px 10px !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  color: rgba(255, 255, 255, 0.88) !important;
  letter-spacing: 0.3px !important;
  line-height: 1 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  margin: 0 !important;
}

/* 3. Playback Controls Container [⏮ ▶ ⏭] */
[data-testid="audioplayerplaybackcontrols"] {
  flex: 0 0 auto !important;
  width: auto !important;
  min-width: 110px !important;
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  justify-content: flex-end !important;
  gap: 8px !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  margin: 0 !important;
  padding: 0 !important;
}

[data-testid="audioplayerplaybackcontrols"] .vkui-padding-inline {
  padding: 0 !important;
  margin: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex: 0 0 36px !important;
  width: 36px !important;
  height: 36px !important;
}

[data-testid="audioplayerplaybackcontrols"] button {
  position: static !important;
  top: auto !important;
  right: auto !important;
  bottom: auto !important;
  left: auto !important;
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  cursor: pointer !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  margin: 0 !important;
  transition: transform 0.15s ease !important;
}

[data-testid="audioplayerplaybackcontrols"] button:hover {
  transform: scale(1.08) !important;
}

/* Backward button (⏮) */
[data-testid="audio-player-controls-backward-button"] {
  position: static !important;
  flex: 0 0 28px !important;
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  min-height: 28px !important;
  max-width: 28px !important;
  max-height: 28px !important;
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  opacity: 0.9 !important;
}

[data-testid="audio-player-controls-backward-button"] svg {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  width: 22px !important;
  height: 22px !important;
}

/* Play/Pause state button: Solid White Circle (~36px) matching Apple Music */
#vk-lyrics-dock [data-testid="audio-player-controls-state-button"],
[data-testid="audio-player-controls-state-button"] {
  position: static !important;
  flex: 0 0 36px !important;
  width: 36px !important;
  height: 36px !important;
  min-width: 36px !important;
  min-height: 36px !important;
  max-width: 36px !important;
  max-height: 36px !important;
  border-radius: 50% !important;
  background: #111319 !important;
  background-color: #111319 !important;
  border: none !important;
  outline: none !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45) !important;
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  opacity: 1 !important;
  overflow: hidden !important;
  cursor: pointer !important;
  padding: 0 !important;
  margin: 0 !important;
  transition: transform 0.15s ease !important;
}

#vk-lyrics-dock [data-testid="audio-player-controls-state-button"]:hover,
[data-testid="audio-player-controls-state-button"]:hover {
  transform: scale(1.08) !important;
}

#vk-lyrics-dock [data-testid="audio-player-controls-state-button"]:active,
[data-testid="audio-player-controls-state-button"]:active {
  transform: scale(0.96) !important;
}

/* For VK's circle cutout icons (play_circle_28 / pause_circle_28):
   The SVG itself IS the white circle (36px), and the black button background shines through the cutout hole */
#vk-lyrics-dock [data-testid="audio-player-controls-state-button"] svg,
[data-testid="audio-player-controls-state-button"] svg {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  width: 36px !important;
  height: 36px !important;
  min-width: 36px !important;
  min-height: 36px !important;
  max-width: 36px !important;
  max-height: 36px !important;
  display: block !important;
  margin: 0 !important;
  padding: 0 !important;
  opacity: 1 !important;
}

#vk-lyrics-dock [data-testid="audio-player-controls-state-button"] svg path,
[data-testid="audio-player-controls-state-button"] svg path {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  opacity: 1 !important;
}

/* Fallback: if a bare non-circle icon is rendered, button is white circle, icon is black */
#vk-lyrics-dock [data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])),
[data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])) {
  background: #FFFFFF !important;
  background-color: #FFFFFF !important;
}

#vk-lyrics-dock [data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])) svg,
#vk-lyrics-dock [data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])) svg path,
[data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])) svg,
[data-testid="audio-player-controls-state-button"]:has(svg:not([class*="circle"])) svg path {
  fill: #111319 !important;
  color: #111319 !important;
  width: 20px !important;
  height: 20px !important;
  min-width: 20px !important;
  min-height: 20px !important;
}


/* Forward button (⏭) */
[data-testid="audio-player-controls-forward-button"] {
  position: static !important;
  flex: 0 0 28px !important;
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  min-height: 28px !important;
  max-width: 28px !important;
  max-height: 28px !important;
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
  opacity: 0.9 !important;
}

[data-testid="audio-player-controls-forward-button"] svg {
  fill: #FFFFFF !important;
  color: #FFFFFF !important;
  width: 22px !important;
  height: 22px !important;
}


/* Scrollbars */
::-webkit-scrollbar {
  width: 8px !important;
  height: 8px !important;
}

::-webkit-scrollbar-track {
  background: transparent !important;
}

::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.15) !important;
  border-radius: 4px !important;
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.28) !important;
}

/* ==========================================================================
   GENIUS LYRICS & KARAOKE (LIQUID GLASS INTEGRATION)
   ========================================================================== */

/* Top bar: Tabs & Font controls */
.vk-lyrics-top-bar {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  padding: 4px 20px 8px 20px !important;
  width: 100% !important;
  box-sizing: border-box !important;
  flex-shrink: 0 !important;
  z-index: 25 !important;
  user-select: none !important;
  min-height: 38px !important;
  height: 38px !important;
  position: relative !important;
}

.vk-lyrics-tabs {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  flex: 0 0 auto !important;
}

#vk-tab-original,
.vk-lyrics-tab {
  appearance: none !important;
  -webkit-appearance: none !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 14px !important;
  background: rgba(255, 255, 255, 0.10) !important;
  backdrop-filter: blur(16px) !important;
  -webkit-backdrop-filter: blur(16px) !important;
  color: rgba(255, 255, 255, 0.85) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  line-height: 28px !important;
  height: 28px !important;
  min-height: 28px !important;
  max-height: 28px !important;
  padding: 0 16px !important;
  box-sizing: border-box !important;
  flex: 0 0 auto !important;
  flex-grow: 0 !important;
  flex-shrink: 0 !important;
  width: auto !important;
  max-width: max-content !important;
  cursor: pointer !important;
  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease !important;
  outline: none !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  margin: 0 !important;
}

#vk-tab-original span,
.vk-lyrics-tab span {
  display: inline-block !important;
  color: inherit !important;
  pointer-events: none !important;
}

#vk-tab-original:not(.active):hover,
.vk-lyrics-tab:not(.active):hover {
  background: rgba(255, 255, 255, 0.16) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
}

#vk-tab-original.active,
.vk-lyrics-tab.active,
.vk-lyrics-tab[data-active="true"] {
  background: rgba(30, 85, 175, 0.32) !important;
  background-color: rgba(30, 85, 175, 0.32) !important;
  color: #5bb3ff !important;
  border: 1px solid #4599FF !important;
  border-color: #4599FF !important;
  font-weight: 600 !important;
  box-shadow: 0 0 14px rgba(69, 153, 255, 0.55), inset 0 0 6px rgba(69, 153, 255, 0.3) !important;
}

#vk-tab-original.active span,
.vk-lyrics-tab.active span {
  color: #5bb3ff !important;
}

#vk-tab-original.active:hover,
#vk-tab-original.active:focus,
#vk-tab-original.active:active,
.vk-lyrics-tab.active:hover,
.vk-lyrics-tab.active:focus,
.vk-lyrics-tab.active:active {
  background: rgba(30, 85, 175, 0.42) !important;
  background-color: rgba(30, 85, 175, 0.42) !important;
  color: #5bb3ff !important;
  border-color: #4599FF !important;
}

.vk-lyrics-split-tab {
  display: inline-flex !important;
  align-items: center !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 14px !important;
  overflow: hidden !important;
  background: rgba(255, 255, 255, 0.10) !important;
  backdrop-filter: blur(16px) !important;
  -webkit-backdrop-filter: blur(16px) !important;
  height: 28px !important;
  min-height: 28px !important;
  max-height: 28px !important;
  box-sizing: border-box !important;
  flex: 0 0 auto !important;
  flex-grow: 0 !important;
  flex-shrink: 0 !important;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
  margin: 0 !important;
}

.vk-lyrics-split-tab:hover {
  border-color: rgba(255, 255, 255, 0.28) !important;
}

.vk-lyrics-split-tab.active {
  border: 1px solid #ffd600 !important;
  border-color: #ffd600 !important;
  background: rgba(255, 214, 0, 0.16) !important;
  box-shadow: 0 0 14px rgba(255, 214, 0, 0.45), inset 0 0 6px rgba(255, 214, 0, 0.22) !important;
}

.vk-lyrics-split-tab .vk-tab-genius {
  border: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  padding: 0 13px 0 15px !important;
  color: rgba(255, 255, 255, 0.85) !important;
  height: 28px !important;
  min-height: 28px !important;
  max-height: 28px !important;
  line-height: 28px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex: 0 0 auto !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  cursor: pointer !important;
  outline: none !important;
  margin: 0 !important;
}

.vk-lyrics-split-tab.active .vk-tab-genius {
  background: transparent !important;
  color: #ffd84d !important;
  font-weight: 600 !important;
}

.vk-lyrics-split-tab.active .vk-tab-genius span {
  color: #ffd84d !important;
}

.vk-lyrics-split-tab.active:hover .vk-tab-genius,
.vk-lyrics-split-tab.active .vk-tab-genius:hover {
  background: transparent !important;
  color: #ffd84d !important;
}

.vk-tab-sync {
  appearance: none !important;
  -webkit-appearance: none !important;
  border: none !important;
  border-left: 1px solid rgba(255, 255, 255, 0.14) !important;
  background: rgba(255, 255, 255, 0.04) !important;
  color: rgba(255, 255, 255, 0.5) !important;
  font-size: 13px !important;
  height: 28px !important;
  min-height: 28px !important;
  max-height: 28px !important;
  line-height: 28px !important;
  padding: 0 11px !important;
  cursor: pointer !important;
  transition: all 0.2s ease !important;
  outline: none !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex: 0 0 auto !important;
  margin: 0 !important;
}

.vk-tab-sync:hover {
  color: #ffffff !important;
  background: rgba(255, 255, 255, 0.14) !important;
}

.vk-tab-sync[data-active="true"] {
  color: #ffd84d !important;
  background: rgba(255, 216, 77, 0.16) !important;
  text-shadow: 0 0 10px rgba(255, 216, 77, 0.6) !important;
}

.vk-tab-sync[data-active="false"] {
  color: rgba(255, 255, 255, 0.35) !important;
  background: transparent !important;
  text-decoration: none !important;
}

.vk-lyrics-split-tab.active .vk-tab-sync {
  border-left-color: rgba(255, 214, 0, 0.25) !important;
  background: rgba(0, 0, 0, 0.18) !important;
}

.vk-lyrics-split-tab.active .vk-tab-sync[data-active="true"] {
  color: #ffd84d !important;
  background: rgba(255, 216, 77, 0.25) !important;
  text-shadow: 0 0 8px rgba(255, 216, 77, 0.6) !important;
  border-left-color: rgba(255, 214, 0, 0.35) !important;
}

.vk-lyrics-split-tab.active .vk-tab-sync[data-active="false"] {
  color: rgba(255, 255, 255, 0.4) !important;
  background: rgba(0, 0, 0, 0.18) !important;
  text-shadow: none !important;
  border-left-color: rgba(255, 214, 0, 0.25) !important;
}

.vk-lyrics-font-ctrls {
  display: inline-flex !important;
  align-items: center !important;
  gap: 3px !important;
  background: rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(16px) !important;
  -webkit-backdrop-filter: blur(16px) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 14px !important;
  padding: 0 7px !important;
  height: 28px !important;
  min-height: 28px !important;
  max-height: 28px !important;
  box-sizing: border-box !important;
  flex: 0 0 auto !important;
}

.vk-font-btn {
  appearance: none !important;
  border: none !important;
  background: transparent !important;
  color: rgba(255, 255, 255, 0.75) !important;
  font-size: 11px !important;
  font-weight: 700 !important;
  cursor: pointer !important;
  padding: 4px 6px !important;
  border-radius: 6px !important;
  transition: all 0.15s ease !important;
  outline: none !important;
}

.vk-font-btn:hover {
  background: rgba(255, 255, 255, 0.15) !important;
  color: #ffffff !important;
}

.vk-font-val {
  font-size: 11px !important;
  font-weight: 600 !important;
  color: rgba(255, 255, 255, 0.65) !important;
  min-width: 28px !important;
  text-align: center !important;
}

/* Panel & Lyrics content */
#vk-genius-panel {
  display: none;
  position: relative !important;
  width: 100% !important;
  box-sizing: border-box !important;
  flex: 1 1 auto !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  padding: 8px 24px 84px 24px !important;
  min-height: 0 !important;
  margin: 0 !important;
  --vk-genius-font-size: 15px;
  --vk-genius-accent: #5bb3ff;
}

/* Hide native lyrics lines only when Genius is active */
#vk-unified-lyrics-card.vk-genius-active [class*="styles__content"],
#vk-unified-lyrics-card.vk-genius-active [class*="MusicLyricsLayout__content"],
#vk-unified-lyrics-card.vk-genius-active [class*="Content"]:not(#vk-genius-content),
#vk-unified-lyrics-card.vk-genius-active [class*="content"]:not(#vk-genius-content) {
  display: none !important;
}

.vk-genius-canvas {
  position: absolute !important;
  top: 0 !important;
  left: 0 !important;
  width: 100% !important;
  height: 100% !important;
  pointer-events: none !important;
  z-index: 0 !important;
  border-radius: 16px !important;
  opacity: 0.35 !important;
}

.vk-genius-lyrics {
  position: relative !important;
  z-index: 1 !important;
  white-space: normal !important;
  line-height: 1.85 !important;
  margin: 0 !important;
  font-size: var(--vk-genius-font-size, 15px) !important;
}

.vk-lyric-line {
  display: block !important;
  white-space: pre-wrap !important;
  min-height: unset !important;
  line-height: 1.4 !important;
  padding: 6px 12px !important;
  margin: 3px 0 !important;
  border-radius: 12px !important;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
  color: rgba(255, 255, 255, 0.88) !important;
  box-sizing: border-box !important;
}

.vk-genius-lyrics.following .vk-lyric-line {
  color: rgba(255, 255, 255, 0.42) !important;
}

.vk-genius-lyrics.following .vk-lyric-line.active {
  color: #ffffff !important;
  font-weight: 700 !important;
  background: rgba(var(--vk-genius-accent-rgb, 91, 179, 255), 0.16) !important;
  backdrop-filter: blur(16px) !important;
  -webkit-backdrop-filter: blur(16px) !important;
  border: 1.5px solid rgba(var(--vk-genius-accent-rgb, 91, 179, 255), 0.70) !important;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.45), 0 0 22px rgba(var(--vk-genius-accent-rgb, 91, 179, 255), 0.50), inset 0 1px 1.5px rgba(255, 255, 255, 0.45) !important;
  text-shadow: 0 0 12px rgba(var(--vk-genius-accent-rgb, 91, 179, 255), 0.65) !important;
  transform: scale(1.02) !important;
}

.vk-annotation-group {
  background: rgba(91, 179, 255, 0.12) !important;
  border-left: 3px solid #5bb3ff !important;
  border-radius: 0 8px 8px 0 !important;
  margin: 6px 0 !important;
  padding: 3px 6px !important;
  cursor: pointer !important;
  transition: background 0.15s ease !important;
}

.vk-annotation-group:hover {
  background: rgba(91, 179, 255, 0.22) !important;
}

.vk-annotated-inline {
  background: rgba(91, 179, 255, 0.16) !important;
  border-bottom: 2px solid #5bb3ff !important;
  border-radius: 3px !important;
  cursor: pointer !important;
  padding: 1px 4px !important;
  transition: background 0.15s ease !important;
}

.vk-annotated-inline:hover {
  background: rgba(91, 179, 255, 0.32) !important;
}

.vk-annotation-box {
  position: relative !important;
  z-index: 3 !important;
  display: block !important;
  margin: 10px 0 14px !important;
  padding: 14px 16px !important;
  background: rgba(20, 24, 38, 0.88) !important;
  backdrop-filter: blur(30px) saturate(180%) !important;
  -webkit-backdrop-filter: blur(30px) saturate(180%) !important;
  border: 1px solid rgba(255, 255, 255, 0.2) !important;
  border-left: 3.5px solid #5bb3ff !important;
  border-radius: 14px !important;
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.25) !important;
  font-size: 13px !important;
  line-height: 1.55 !important;
  color: #e5e9f0 !important;
  animation: vkGeniusPop 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

@keyframes vkGeniusPop {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.98);
  }

  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.vk-annotation-header {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  margin-bottom: 8px !important;
  font-size: 11px !important;
  font-weight: 700 !important;
  color: #5bb3ff !important;
  text-transform: uppercase !important;
  letter-spacing: 0.4px !important;
}

.vk-annotation-close {
  appearance: none !important;
  border: none !important;
  background: rgba(255, 255, 255, 0.1) !important;
  color: rgba(255, 255, 255, 0.8) !important;
  width: 22px !important;
  height: 22px !important;
  border-radius: 50% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  cursor: pointer !important;
  font-size: 12px !important;
  transition: all 0.15s ease !important;
}

.vk-annotation-close:hover {
  background: rgba(255, 255, 255, 0.22) !important;
  color: #ffffff !important;
}

.vk-annotation-content {
  color: #f0f3f8 !important;
  white-space: pre-wrap !important;
  word-break: break-word !important;
}

.vk-genius-source {
  position: relative !important;
  z-index: 1 !important;
  font-size: 11px !important;
  color: rgba(255, 255, 255, 0.5) !important;
  margin-top: 18px !important;
  padding-top: 10px !important;
  border-top: 1px solid rgba(255, 255, 255, 0.1) !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 4px !important;
}

.vk-genius-sync-badge {
  color: rgba(255, 255, 255, 0.65) !important;
  font-size: 11px !important;
  display: inline-flex !important;
  align-items: center !important;
  gap: 5px !important;
}

.vk-genius-status {
  position: relative !important;
  z-index: 1 !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 14px !important;
  min-height: 240px !important;
  padding: 32px 16px !important;
  text-align: center !important;
}

.vk-genius-status p {
  margin: 0 !important;
  font-size: 14px !important;
  font-weight: 600 !important;
  color: rgba(255, 255, 255, 0.9) !important;
}

.vk-genius-status .vk-detail {
  font-size: 12px !important;
  font-weight: 400 !important;
  color: rgba(255, 255, 255, 0.55) !important;
  max-width: 320px !important;
}

.vk-genius-spinner {
  width: 26px !important;
  height: 26px !important;
  border: 2.5px solid rgba(255, 255, 255, 0.18) !important;
  border-top-color: #5bb3ff !important;
  border-radius: 50% !important;
  animation: vkGeniusSpin 0.75s linear infinite !important;
}

@keyframes vkGeniusSpin {
  to {
    transform: rotate(360deg);
  }
}

.vk-genius-search-link {
  display: inline-block !important;
  border-radius: 20px !important;
  padding: 7px 16px !important;
  background: rgba(91, 179, 255, 0.18) !important;
  border: 1px solid rgba(91, 179, 255, 0.35) !important;
  color: #ffffff !important;
  text-decoration: none !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  transition: all 0.2s ease !important;
}

.vk-genius-search-link:hover {
  background: rgba(91, 179, 255, 0.28) !important;
  box-shadow: 0 0 14px rgba(91, 179, 255, 0.4) !important;
}

/* All Top-Level Modal & Popout Containers */
[class*="vkit-saxXpp"]:has([role="dialog"]),
[class*="vkit-saxXpp"]:has([class*="ModalBox"]),
[class*="vkit-saxXpp"]:has([class*="ModalCard"]),
[class*="vkit-saxXpp"]:has([class*="MusicLyrics"]),
.vkuiAppRoot__modal,
.vkuiAppRoot__popout,
[class*="AppRoot__modal"],
[class*="AppRoot__popout"],
.vkuiModalRoot,
.vkuiPopoutRoot,
.vkuiModalRoot__viewport,
.vkuiPopoutWrapper,
[class*="ModalRoot"],
[class*="PopoutRoot"],
[class*="PopoutWrapper"],
#box_layer_wrap,
#box_layer,
.box_layer_wrap,
.box_layer,
[class*="AudioLyricsLayer"],
.AudioLyricsLayer {
  position: fixed !important;
  inset: 0 !important;
  z-index: 2000000 !important;
  pointer-events: auto !important;
}

/* Modal Boxes and Cards */
.vkitInternalModalBox,
[class*="InternalModalBox"],
.vkitModal__root,
[class*="Modal__root"],
div[role="dialog"],
div[aria-modal="true"],
.vkuiModalPage,
.vkuiModalCard,
.vkuiModalCardBase,
.box_layout,
.popup_box_container,
[class*="ModalPage"],
[class*="ModalCard"],
[data-vk-mix-modal="true"] {
  position: relative !important;
  z-index: 2000005 !important;
}

.vkuiPopoutWrapper__overlay,
[class*="PopoutWrapper__overlay"],
.vkuiModalRoot__overlay,
[class*="ModalRoot__overlay"],
#box_layer_bg,
.box_layer_bg,
[class*="ModalRoot"] [class*="overlay" i] {
  position: fixed !important;
  inset: 0 !important;
  z-index: 1999990 !important;
}

#vk-unified-lyrics-card {
  z-index: 2000008 !important;
}

.vk-lyrics-modal-aura {
  position: fixed !important;
  pointer-events: none !important;
  background-size: cover !important;
  background-position: center !important;
  background-repeat: no-repeat !important;
  filter: blur(85px) saturate(180%) !important;
  opacity: 0.20 !important;
  border-radius: 44px !important;
  will-change: transform, opacity !important;
  transition: transform 0.2s ease-out, opacity 0.2s ease-out !important;
  z-index: 1999900 !important;
}

.vk-lyrics-modal-aura[data-paused="true"] {
  opacity: 0.08 !important;
  transform: scale(0.97) !important;
}`;

function ensureInjectedStyle() {
  try {
    let styleEl = document.getElementById('vk-player-override-style');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'vk-player-override-style';
      styleEl.textContent = pureMusicCss;
      const target = document.head || document.documentElement;
      if (target) target.appendChild(styleEl);
    } else if (styleEl.textContent !== pureMusicCss) {
      styleEl.textContent = pureMusicCss;
    }
  } catch (e) { }
}

// Eliminate sidebar and set symmetrical left/right margins (Throttled for zero lag)
let lastPruneTime = 0;
function pruneSidebarAndFixLayout() {
  const now = Date.now();
  if (now - lastPruneTime < 800) return;
  lastPruneTime = now;

  // Only run layout modifications if on audio pages
  if (window.location && window.location.pathname && !window.location.pathname.includes('audio')) {
    return;
  }

  try {
    const junkSelectors = [
      '#layout_sidebar',
      '[class*="LayoutWrapper__sidebar"]',
      '[class*="layout_sidebar"]',
      '#side_bar',
      '#side_bar_wrap',
      '#side_bar_inner',
      '.side_bar_nav',
      '.vkuiSplitCol--side',
      '[class*="SplitCol--side"]',
      '.vkuiSplitLayout__side',
      'aside',
      '.LeftMenu',
      '[class*="LeftMenu"]',
      '[class*="left_menu"]',
      'nav[aria-label="Основное"]',
      'nav[aria-label="Основная"]',
      '#chat_onl_wrap',
      '.ChatWidget',
      '[class*="ChatWidget"]',
      '.ChatFloatingDock',
      '[class*="FloatingDock"]'
    ];

    for (const sel of junkSelectors) {
      const items = document.querySelectorAll(sel);
      for (const el of items) {
        el.style.setProperty('display', 'none', 'important');
        el.style.setProperty('width', '0px', 'important');
        el.style.setProperty('min-width', '0px', 'important');
        el.style.setProperty('max-width', '0px', 'important');
        el.style.setProperty('height', '0px', 'important');
        el.style.setProperty('margin', '0px', 'important');
        el.style.setProperty('padding', '0px', 'important');
        el.style.setProperty('position', 'absolute', 'important');
        el.style.setProperty('left', '-9999px', 'important');
        el.style.setProperty('top', '-9999px', 'important');
        el.style.setProperty('visibility', 'hidden', 'important');
        el.style.setProperty('pointer-events', 'none', 'important');
      }
    }

    // Safely move top navigation & audio players offscreen (NEVER touch parent containers!)
    const offscreenPlayers = document.querySelectorAll(
      '[data-testid="AudioPage_PlayerBlock"], [data-testid="AudioPlayerBlock_LayoutGroups"], #page_header_cont, #page_header_wrap, #page_header, header.HeaderNav__header, [class*="HeaderNav__header"], .top_audio_player, .audio_page_player, .audio_page_player_wrap, .audio_page_player_placeholder, [class*="AudioPlayerSticky"], [class*="StickyPlayer"], [data-testid="audio_page_player"]'
    );
    for (const p of offscreenPlayers) {
      p.style.setProperty('position', 'fixed', 'important');
      p.style.setProperty('top', '-9999px', 'important');
      p.style.setProperty('left', '-9999px', 'important');
      p.style.setProperty('width', '1px', 'important');
      p.style.setProperty('height', '1px', 'important');
      p.style.setProperty('max-height', '1px', 'important');
      p.style.setProperty('opacity', '0.001', 'important');
      p.style.setProperty('clip', 'rect(0,1px,1px,0)', 'important');
    }

  } catch (e) { }
}

// Надежный принудительный рендер стекла на все секции каталога без ожидания hover
function applyGlassToCatalogSections() {
  try {
    const selectors = [
      '.CatalogBlock',
      '[class*="CatalogBlock"]:not([class*="__"])',
      '.CatalogSection',
      '[class*="CatalogSection"]:not([class*="__"])',
      '.MusicCatalogBlock',
      '[class*="MusicCatalogBlock"]',
      '.vkuiGroup:not([class*="__"])',
      '[class*="vkuiGroup"]:not([class*="__"])',
      '.audio_content > .vkuiGroup',
      '.audio_page_layout .vkuiGroup',
      '[class*="GroupCard"]',
      '[class*="Group__root"]',
      '.vkitGroupCard__root',
      '.vkitInternalGroupCard',
      '[class*="SectionWrapper"]:not([class*="__"])',
      '.PageBlock',
      '.page_block',
      '[data-zalupify-glass="true"]'
    ];

    const sections = document.querySelectorAll(selectors.join(', '));
    for (const sec of sections) {
      if (sec.closest('#vk-unified-lyrics-card, [data-vk-mix-modal], .vkuiModalCardBase, #page_header, .vkuiModalCard, .AudioLyricsLayer')) continue;

      // Avoid double-wrapping if an ancestor already matches
      const parentBlock = sec.parentElement?.closest(selectors.join(', '));
      if (parentBlock && !parentBlock.closest('#vk-unified-lyrics-card, [data-vk-mix-modal], .vkuiModalCardBase')) {
        sec.style.setProperty('background', 'transparent', 'important');
        sec.style.setProperty('border', 'none', 'important');
        sec.style.setProperty('box-shadow', 'none', 'important');
        sec.style.setProperty('backdrop-filter', 'none', 'important');
        sec.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
        continue;
      }

      // Принудительно задаем объемное стекло с постоянным свечением
      sec.setAttribute('data-zalupify-glass', 'true');
      sec.style.setProperty('display', 'block', 'important');
      sec.style.setProperty('visibility', 'visible', 'important');
      sec.style.setProperty('opacity', '1', 'important');
      sec.style.setProperty('position', 'relative', 'important');

      // Динамический z-index: если в блоке активен поиск или открыт дропдаун, приподнимаем его над остальными секциями
      const isSearchActive = sec.matches(':focus-within') ||
        Boolean(sec.querySelector('input, [class*="Search"], [class*="search"], [class*="Suggest"], [class*="suggest"], .ui_search_suggestions, [class*="SearchResults"]'));
      sec.style.setProperty('z-index', isSearchActive ? '50000' : '2', 'important');
      sec.style.setProperty('overflow', 'visible', 'important');

      sec.style.setProperty('transform', 'translateY(-1px)', 'important');
      sec.style.setProperty('background', 'linear-gradient(135deg, rgba(255, 255, 255, 0.08) 0%, rgba(20, 24, 38, 0.42) 100%)', 'important');
      sec.style.setProperty('background-color', 'rgba(18, 22, 34, 0.38)', 'important');
      sec.style.setProperty('backdrop-filter', 'blur(45px) saturate(220%) contrast(105%)', 'important');
      sec.style.setProperty('-webkit-backdrop-filter', 'blur(45px) saturate(220%) contrast(105%)', 'important');
      sec.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.26)', 'important');
      sec.style.setProperty('border-top', '1.5px solid rgba(255, 255, 255, 0.55)', 'important');
      sec.style.setProperty('border-radius', '22px', 'important');
      sec.style.setProperty('box-shadow', 'inset 0 1.5px 2.5px rgba(255, 255, 255, 0.50), 0 18px 48px rgba(0, 0, 0, 0.60)', 'important');
      sec.style.setProperty('padding', '16px 20px', 'important');
      sec.style.setProperty('margin-bottom', '16px', 'important');
      sec.style.setProperty('box-sizing', 'border-box', 'important');
    }
  } catch (e) { }
}

// Слушатели фокуса для мгновенного подъема блока с поиском над последующими блоками
if (!window.__hasSearchZIndexListener) {
  window.__hasSearchZIndexListener = true;
  document.addEventListener('focusin', (e) => {
    const block = e.target.closest && e.target.closest('.CatalogBlock, [class*="CatalogBlock"], .CatalogSection, [class*="CatalogSection"], .vkuiGroup, .ui_search_wrap, .audio_search_wrap, [class*="Search"]');
    if (block) {
      block.style.setProperty('z-index', '50000', 'important');
      block.style.setProperty('overflow', 'visible', 'important');
    }
  }, true);

  document.addEventListener('focusout', (e) => {
    const block = e.target.closest && e.target.closest('.CatalogBlock, [class*="CatalogBlock"], .CatalogSection, [class*="CatalogSection"], .vkuiGroup, .ui_search_wrap, .audio_search_wrap, [class*="Search"]');
    if (block) {
      setTimeout(() => {
        if (!block.matches(':focus-within') && !block.querySelector('input:focus')) {
          const hasSearchInput = Boolean(block.querySelector('input, [class*="Search"], [class*="search"]'));
          block.style.setProperty('z-index', hasSearchInput ? '50000' : '2', 'important');
        }
      }, 200);
    }
  }, true);
}

function styleActiveModals() {
  try {
    // 0. Ensure all modal roots and popout containers are strictly in top layer
    const modalContainers = document.querySelectorAll(
      '[class*="vkit-saxXpp"]:has([role="dialog"]), [class*="vkit-saxXpp"]:has([class*="ModalBox"]), [class*="vkit-saxXpp"]:has([class*="ModalCard"]), [class*="vkit-saxXpp"]:has([class*="MusicLyrics"]), .vkuiAppRoot__modal, .vkuiAppRoot__popout, [class*="AppRoot__modal"], [class*="AppRoot__popout"], .vkuiModalRoot, .vkuiPopoutRoot, .vkuiModalRoot__viewport, .vkuiPopoutWrapper, [class*="ModalRoot"], [class*="PopoutRoot"], [class*="PopoutWrapper"], #box_layer_wrap, #box_layer'
    );
    for (const mc of modalContainers) {
      mc.style.setProperty('z-index', '2000000', 'important');
      mc.style.setProperty('position', 'fixed', 'important');
    }

    // Elevate search inputs and active search dropdowns above all catalog blocks
    const searchInputs = document.querySelectorAll('input[type="search"], [data-testid="audio_search_input"], [class*="SearchInput"] input, .ui_search_input_block input');
    for (const inp of searchInputs) {
      const container = inp.closest('.CatalogBlock, .CatalogSection, .MusicCatalogBlock, [class*="CatalogBlock"], [class*="CatalogSection"], [class*="audio_page__search"], [class*="SearchWrap"], [class*="Catalog__search"]');
      if (container) {
        container.style.setProperty('position', 'relative', 'important');
        if (document.activeElement === inp || (inp.value && inp.value.trim())) {
          container.style.setProperty('z-index', '100000', 'important');
          container.style.setProperty('overflow', 'visible', 'important');
        }
      }
    }

    // Elevate suggestions, popups and poppers
    const popups = document.querySelectorAll('.ui_search_suggestions, [class*="SearchSuggestions"], [class*="SearchResults"], [class*="SearchDropdown"], .vkuiPopper, [class*="Popper"]');
    for (const pop of popups) {
      pop.style.setProperty('z-index', '2000000', 'important');
    }

    // 1. All General Modal Cards (Share popouts, confirmation boxes, VK Mix, Upload)
    const cards = document.querySelectorAll(
      '.vkuiModalCardBase, [class*="ModalCardBase"], .vkuiModalPage__in, [class*="ModalPage__in"], .vkuiModalPage, [class*="ModalPage"]:not([class*="__overlay"]):not([class*="__content"]):not([class*="__header"]), .vkuiModalCard, [class*="ModalCard"]:not([class*="__overlay"]):not([class*="__content"]):not([class*="__header"]), [class*="ModalBox"]:not([class*="InternalModalBox"]:has([class*="MusicLyrics"])), div[role="dialog"]:not(.vkuiPopoutWrapper):not(.vkuiModalRoot):not([class*="AudioLyrics"]), .box_layout, .popup_box_container, .share_box, .audio_upload_box, [data-testid*="MusicAudio_Share"]'
    );
    for (const card of cards) {
      // Do not touch or modify the unified lyrics card in styleActiveModals!
      if (
        card.id === 'vk-unified-lyrics-card' ||
        card.closest('#vk-unified-lyrics-card') ||
        card.getAttribute('data-testid') === 'audio-lyrics-modal' ||
        card.closest('[data-testid="audio-lyrics-modal"]') ||
        card.querySelector('#vk-unified-lyrics-card, [data-testid="audio_lyrics_player"], [data-testid="audio-lyrics-modal"], [class*="MusicLyricsLayout"], [class*="MusicLyricsPlayer"], [class*="MusicLyrics"]') ||
        card.matches('[class*="AudioLyrics"], [class*="Lyrics"], [class*="lyrics" i]') ||
        card.closest('[class*="AudioLyrics"], [class*="Lyrics"], [class*="lyrics" i]') ||
        card.hasAttribute('data-vk-mix-modal') ||
        (card.textContent || '').includes('Настроить VK Микс') ||
        (card.textContent || '').includes('VK Микс')
      ) {
        continue;
      }
      card.style.setProperty('background', 'rgba(22, 26, 38, 0.78)', 'important');
      card.style.setProperty('background-color', 'rgba(22, 26, 38, 0.78)', 'important');
      card.style.setProperty('backdrop-filter', 'blur(50px) saturate(200%) contrast(105%)', 'important');
      card.style.setProperty('-webkit-backdrop-filter', 'blur(50px) saturate(200%) contrast(105%)', 'important');
      card.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.18)', 'important');
      card.style.setProperty('border-radius', '26px', 'important');
      card.style.setProperty('box-shadow', 'inset 0 1px 1.5px rgba(255, 255, 255, 0.38), inset 0 -1px 1px rgba(0, 0, 0, 0.3), 0 28px 80px rgba(0, 0, 0, 0.85)', 'important');
      card.style.setProperty('color', '#FFFFFF', 'important');
      card.style.setProperty('overflow', 'hidden', 'important');
      card.style.setProperty('z-index', '2000000', 'important');

      // Strip solid background from inner structural wrappers to let glassmorphism shine through
      const inners = card.querySelectorAll(
        '.vkuiModalCardBase__container, .vkuiModalCardBase__body, .vkuiModalCardBase__header, .vkuiModalCardBase__actions, [class*="ModalCardBase__container"], [class*="ModalCardBase__body"], [class*="ModalCardBase__header"], [class*="ModalCardBase__actions"], .box_body, .box_controls, .vkuiModalPage__content, [class*="ModalPage__content"]'
      );
      for (const inner of inners) {
        inner.style.setProperty('background', 'transparent', 'important');
        inner.style.setProperty('background-color', 'transparent', 'important');
        inner.style.setProperty('box-shadow', 'none', 'important');
      }

      // Close / Dismiss Button (Top Right circular liquid glass disc with crisp white cross)
      const dismissBtns = [];
      const cancelSvgs = card.querySelectorAll(
        'svg.vkuiIcon--cancel_20, svg.vkuiIcon--cancel_24, svg[class*="cancel" i], svg[class*="cross" i], svg[class*="dismiss" i], svg[class*="close" i]'
      );
      for (const svg of cancelSvgs) {
        if (svg.closest('#vk-unified-lyrics-card, [data-testid="audio-lyrics-modal"], [class*="MusicLyricsLayout"], [class*="MusicLyrics"]')) continue;
        const btn = svg.closest('button, [role="button"], .vkuiInternalTappable, [class*="Tappable"], div');
        if (btn && !dismissBtns.includes(btn)) dismissBtns.push(btn);
      }
      const explicitBtns = card.querySelectorAll(
        '.vkuiModalCardBase__dismiss, .vkuiModalCardBase__dismiss button, [class*="ModalCardBase__dismiss"], [class*="ModalCardBase__dismiss"] button, .vkuiModalDismissButton, [class*="ModalDismissButton"], [class*="dismiss" i], [class*="dismiss" i] button, button[aria-label*="акрыть" i], [role="button"][aria-label*="акрыть" i], button[aria-label*="тмена" i], .box_x_button, [data-testid*="close" i]'
      );
      for (const b of explicitBtns) {
        if (b.closest('#vk-unified-lyrics-card, [data-testid="audio-lyrics-modal"], [class*="MusicLyricsLayout"], [class*="MusicLyrics"]')) continue;
        if (!dismissBtns.includes(b)) dismissBtns.push(b);
      }

      // Filter out any parent wrappers that contain another dismiss button so we never style both wrapper and child
      const uniqueDismissBtns = dismissBtns.filter(btn => {
        return !dismissBtns.some(other => other !== btn && btn.contains(other));
      });

      for (const btn of uniqueDismissBtns) {
        if (btn.parentElement && btn.parentElement !== card) {
          btn.parentElement.style.setProperty('background', 'transparent', 'important');
          btn.parentElement.style.setProperty('background-color', 'transparent', 'important');
          btn.parentElement.style.setProperty('border', 'none', 'important');
          btn.parentElement.style.setProperty('box-shadow', 'none', 'important');
        }

        btn.style.setProperty('position', 'absolute', 'important');
        btn.style.setProperty('top', '16px', 'important');
        btn.style.setProperty('right', '16px', 'important');
        btn.style.setProperty('width', '34px', 'important');
        btn.style.setProperty('height', '34px', 'important');
        btn.style.setProperty('min-width', '34px', 'important');
        btn.style.setProperty('min-height', '34px', 'important');
        btn.style.setProperty('border-radius', '50%', 'important');
        btn.style.setProperty('background', 'linear-gradient(135deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.08) 100%)', 'important');
        btn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.16)', 'important');
        btn.style.setProperty('backdrop-filter', 'blur(25px) saturate(190%) contrast(110%)', 'important');
        btn.style.setProperty('-webkit-backdrop-filter', 'blur(25px) saturate(190%) contrast(110%)', 'important');
        btn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.32)', 'important');
        btn.style.setProperty('box-shadow', 'inset 0 1px 1.5px rgba(255, 255, 255, 0.55), inset 0 -1px 1px rgba(0, 0, 0, 0.2), 0 8px 20px rgba(0, 0, 0, 0.35)', 'important');
        btn.style.setProperty('display', 'flex', 'important');
        btn.style.setProperty('align-items', 'center', 'important');
        btn.style.setProperty('justify-content', 'center', 'important');
        btn.style.setProperty('color', '#FFFFFF', 'important');
        btn.style.setProperty('fill', '#FFFFFF', 'important');
        btn.style.setProperty('cursor', 'pointer', 'important');
        btn.style.setProperty('pointer-events', 'auto', 'important');
        btn.style.setProperty('opacity', '1', 'important');
        btn.style.setProperty('visibility', 'visible', 'important');
        btn.style.setProperty('z-index', '1000', 'important');
        btn.style.setProperty('margin', '0', 'important');
        btn.style.setProperty('padding', '0', 'important');

        // Hide text spans like "Закрыть" that could misalign the SVG
        const spans = btn.querySelectorAll('span');
        for (const sp of spans) {
          sp.style.setProperty('display', 'none', 'important');
        }

        const svgs = btn.querySelectorAll('svg');
        if (svgs.length > 0) {
          for (const s of svgs) {
            s.style.setProperty('display', 'block', 'important');
            s.style.setProperty('width', '14px', 'important');
            s.style.setProperty('height', '14px', 'important');
            s.style.setProperty('color', '#FFFFFF', 'important');
            s.style.setProperty('fill', '#FFFFFF', 'important');
            s.style.setProperty('stroke', '#FFFFFF', 'important');
            s.style.setProperty('opacity', '1', 'important');
            for (const child of s.querySelectorAll('*')) {
              child.style.setProperty('fill', '#FFFFFF', 'important');
              child.style.setProperty('color', '#FFFFFF', 'important');
              child.style.setProperty('stroke', '#FFFFFF', 'important');
              child.style.setProperty('opacity', '1', 'important');
            }
          }
        } else if (!btn.querySelector('.vk-custom-close-cross')) {
          btn.innerHTML = '<svg class="vk-custom-close-cross" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block!important;width:14px!important;height:14px!important;pointer-events:none!important;"><path d="M11 3L3 11M3 3L11 11" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        }

        if (!btn.__hasDismissListener) {
          btn.__hasDismissListener = true;
          btn.addEventListener('click', () => {
            setTimeout(() => {
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
              window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
            }, 10);
          });
        }
      }

      // Playlist Modal: Shift Share button and More (•••) button left in modal header so circular close button doesn't overlap
      function shiftPlaylistHeaderBtn(btn) {
        if (!btn) return;
        btn.style.setProperty('position', 'relative', 'important');
        btn.style.setProperty('left', '-50px', 'important');
        btn.style.setProperty('cursor', 'pointer', 'important');
        btn.style.setProperty('pointer-events', 'auto', 'important');
        btn.style.setProperty('z-index', '10', 'important');
      }

      // 1. More (•••) button: find by SVG
      const headerMoreSvgs = card.querySelectorAll(
        'svg.vkuiIcon--more_horizontal_24, svg.vkuiIcon--more_horizontal_28, svg.vkuiIcon--more_24, svg[class*="more_horizontal" i], svg[class*="more" i]'
      );
      for (const svg of headerMoreSvgs) {
        if (svg.closest('.audio_row, [class*="AudioRow"], [class*="track"], [class*="Track"], [class*="row"], [class*="Audio"], .ui_actions_menu, [class*="ActionSheet"], [class*="ActionsMenu"], [class*="Popover"], [role="menu"], [role="menuitem"]')) continue;
        const btn = svg.closest('button, [role="button"], .vkuiInternalTappable, .vkuiTappable, [class*="Tappable"], .vkuiIconButton, [class*="IconButton"], .vkuiPanelHeaderButton, [class*="PanelHeaderButton"], a, div');
        if (btn) shiftPlaylistHeaderBtn(btn);
      }

      // 2. Share (⤤) button: find by SVG
      const headerShareSvgs = card.querySelectorAll(
        'svg.vkuiIcon--share_outline_24, svg.vkuiIcon--share_outline_28, svg.vkuiIcon--share_24, svg.vkuiIcon--share_28, svg[class*="share" i]'
      );
      for (const svg of headerShareSvgs) {
        if (svg.closest('.audio_row, [class*="AudioRow"], [class*="track"], [class*="Track"], [class*="row"], [class*="Audio"], .ui_actions_menu, [class*="ActionSheet"], [class*="ActionsMenu"], [class*="Popover"], [role="menu"], [role="menuitem"]')) continue;
        const btn = svg.closest('button, [role="button"], .vkuiInternalTappable, .vkuiTappable, [class*="Tappable"], .vkuiIconButton, [class*="IconButton"], .vkuiPanelHeaderButton, [class*="PanelHeaderButton"], a, div');
        if (btn) shiftPlaylistHeaderBtn(btn);
      }



      // Fields: CustomSelect, SelectMimicry, FormField, Inputs, Textareas
      const fields = card.querySelectorAll(
        '[class*="FormField"], [class*="CustomSelect"], [class*="SelectMimicry"], input:not([type="radio"]):not([type="checkbox"]), textarea'
      );
      for (const f of fields) {
        if ((f.tagName === 'INPUT' || f.tagName === 'TEXTAREA') && f.closest('[class*="FormField"]')) {
          f.style.setProperty('background', 'transparent', 'important');
          f.style.setProperty('background-color', 'transparent', 'important');
          f.style.setProperty('border', 'none', 'important');
          f.style.setProperty('box-shadow', 'none', 'important');
          f.style.setProperty('color', '#FFFFFF', 'important');
          continue;
        }
        f.style.setProperty('background', 'rgba(255, 255, 255, 0.06)', 'important');
        f.style.setProperty('background-color', 'rgba(255, 255, 255, 0.06)', 'important');
        f.style.setProperty('backdrop-filter', 'blur(20px)', 'important');
        f.style.setProperty('-webkit-backdrop-filter', 'blur(20px)', 'important');
        f.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.14)', 'important');
        f.style.setProperty('border-radius', '14px', 'important');
        f.style.setProperty('color', '#FFFFFF', 'important');
        f.style.setProperty('box-shadow', 'inset 0 1px 1px rgba(255, 255, 255, 0.12), 0 2px 8px rgba(0, 0, 0, 0.25)', 'important');
      }

      // Clear grey FormField__border
      const formBorders = card.querySelectorAll('[class*="FormField__border"], [class*="border"]');
      for (const fb of formBorders) {
        fb.style.setProperty('background', 'transparent', 'important');
        fb.style.setProperty('background-color', 'transparent', 'important');
        fb.style.setProperty('border', 'none', 'important');
      }

      // Action Button ("Отправить", etc.)
      const actionBtns = card.querySelectorAll(
        '[class*="actions"] button, button[type="submit"], .vkuiButton--mode-primary, [class*="Button--mode-primary"], [class*="Button--appearance-accent"], .box_controls button.FlatButton:last-child'
      );
      for (const btn of actionBtns) {
        if (btn.matches('[class*="dismiss"], .box_x_button')) continue;
        const isDisabled = btn.disabled || btn.getAttribute('aria-disabled') === 'true' || btn.classList.contains('vkuiButton--disabled') || (btn.className && btn.className.includes && btn.className.includes('disabled'));
        if (isDisabled) {
          btn.style.setProperty('background', 'rgba(255, 255, 255, 0.08)', 'important');
          btn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.08)', 'important');
          btn.style.setProperty('color', 'rgba(255, 255, 255, 0.38)', 'important');
          btn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.1)', 'important');
          btn.style.setProperty('border-radius', '12px', 'important');
          btn.style.setProperty('box-shadow', 'none', 'important');
          btn.style.setProperty('cursor', 'not-allowed', 'important');
          btn.style.setProperty('opacity', '0.65', 'important');
        } else {
          btn.style.setProperty('background', 'linear-gradient(180deg, #0A84FF 0%, #0071E3 100%)', 'important');
          btn.style.setProperty('background-color', '#0A84FF', 'important');
          btn.style.setProperty('color', '#FFFFFF', 'important');
          btn.style.setProperty('font-weight', '600', 'important');
          btn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.25)', 'important');
          btn.style.setProperty('border-radius', '12px', 'important');
          btn.style.setProperty('box-shadow', '0 4px 16px rgba(10, 132, 255, 0.45), inset 0 1px 1px rgba(255, 255, 255, 0.35)', 'important');
          btn.style.setProperty('cursor', 'pointer', 'important');
          btn.style.setProperty('opacity', '1', 'important');
        }
      }
    }

    // 2. Dimmer overlay for popouts and classic boxes
    const overlays = document.querySelectorAll(
      '.vkuiPopoutWrapper__overlay, [class*="PopoutWrapper__overlay"], .vkuiModalRoot__overlay, [class*="ModalRoot__overlay"], #box_layer_bg, .box_layer_bg'
    );
    for (const ov of overlays) {
      ov.style.setProperty('background', 'rgba(0, 0, 0, 0.55)', 'important');
      ov.style.setProperty('backdrop-filter', 'blur(16px)', 'important');
      ov.style.setProperty('-webkit-backdrop-filter', 'blur(16px)', 'important');
      ov.style.setProperty('z-index', '1999990', 'important');
    }

    // 3. Unify and enforce iOS Glassmorphism for the Lyrics Modal
    unifyLyricsModal();

    // 4. Align and fix Playlist Actions Dropdown Menu
    alignAndFixPlaylistMenu();

    // 5. Enhance and style VK Mix ("Настроить VK Микс") Modal
    enhanceVkMixModal();
  } catch (e) { }
}

// Dedicated controller to ensure playlist actions dropdown menu stays stably open,
// properly positioned, and that all icons (including "Поделиться") are fully visible and crisp
function alignAndFixPlaylistMenu() {
  try {
    const menus = document.querySelectorAll(
      '[role="menu"], [class*="ActionSheet"], [class*="ActionsMenu"], [class*="Popover"], .ui_actions_menu'
    );
    for (const menu of menus) {
      // 1. Remove rogue 'position: relative' or 'left: -50px' if previously set on the floating container
      if (menu.style.position === 'relative') {
        menu.style.removeProperty('position');
      }
      if (menu.style.left === '-50px') {
        menu.style.removeProperty('left');
      }

      // 2. Clear any rogue shifts on children/SVGs inside the menu
      const innerNodes = menu.querySelectorAll('*');
      for (const node of innerNodes) {
        if (node.style.left === '-50px') node.style.removeProperty('left');
        if (node.style.position === 'relative') node.style.removeProperty('position');
        if (node.style.transform && node.style.transform.includes('-50px')) node.style.removeProperty('transform');
      }

      // 3. Guarantee every SVG inside the menu is crisp, visible, and statically placed
      const svgs = menu.querySelectorAll('svg');
      for (const s of svgs) {
        s.style.setProperty('display', 'block', 'important');
        s.style.setProperty('visibility', 'visible', 'important');
        s.style.setProperty('opacity', '1', 'important');
        s.style.removeProperty('left');
        s.style.removeProperty('position');
        s.style.removeProperty('transform');
        if (s.parentElement) {
          s.parentElement.style.removeProperty('left');
          s.parentElement.style.removeProperty('position');
          s.parentElement.style.removeProperty('transform');
        }
      }

      // 4. Clean up any duplicate injected span icons if previously added
      const customSpans = menu.querySelectorAll('.vk-custom-menu-share-icon');
      for (const cs of customSpans) {
        cs.remove();
      }

      // 5. If this is the playlist actions menu, shift container with margin-left so it aligns nicely under (•••)
      const text = menu.textContent || '';
      if (
        text.includes('Микс по плейлисту') ||
        text.includes('Сделать приватным') ||
        text.includes('Удалить плейлист')
      ) {
        let box = menu;
        let cur = menu;
        while (cur && cur !== document.body) {
          if (cur.className && String(cur.className).toLowerCase().includes('popover')) {
            box = cur;
            break;
          }
          cur = cur.parentElement;
        }
        // Use margin-left: -50px instead of changing position: relative!
        // This keeps position: absolute / Popper completely intact while shifting horizontally.
        if (box && box.style.marginLeft !== '-50px') {
          box.style.setProperty('margin-left', '-50px', 'important');
        }
      }
    }
  } catch (e) { }
}


// ==========================================================================
// GENIUS LYRICS & KARAOKE ENGINE (LIQUID GLASS INTEGRATION)
// ==========================================================================

const VKLG = {
  normalize(value) {
    return String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  },
  similarity(a, b) {
    a = VKLG.normalize(a);
    b = VKLG.normalize(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const left = new Set(a.split(' '));
    const right = new Set(b.split(' '));
    const common = [...left].filter(word => right.has(word)).length;
    return (2 * common) / (left.size + right.size);
  },
  songScore(song, track) {
    return VKLG.similarity(song.title, track.title) * 0.65 + VKLG.similarity(song.artist, track.artist) * 0.35;
  },
  matchingSongs(songs, track) {
    return (songs || [])
      .map(song => ({
        ...song,
        titleMatch: VKLG.similarity(song.title, track.title),
        artistMatch: VKLG.similarity(song.artist, track.artist)
      }))
      .filter(
        song =>
          VKLG.geniusUrl(song.url) &&
          song.titleMatch >= (track.artist ? 0.72 : 0.9) &&
          (!track.artist || song.artistMatch >= 0.2)
      )
      .sort((a, b) => VKLG.songScore(b, track) - VKLG.songScore(a, track));
  },
  geniusUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'genius.com' || url.username || url.password || url.port) return null;
      if (!/^\/[\w%.-]+-lyrics\/?$/i.test(url.pathname)) return null;
      return url.origin + url.pathname;
    } catch {
      return null;
    }
  },
  searchUrl(query) {
    return 'https://genius.com/search?q=' + encodeURIComponent(query);
  },
  extractLyrics(html, Parser = window.DOMParser) {
    try {
      const doc = new Parser().parseFromString(html, 'text/html');
      let containers = [...doc.querySelectorAll('[data-lyrics-container="true"]')];
      if (!containers.length) containers = [...doc.querySelectorAll('.lyrics')];
      if (!containers.length) return null;

      const rawLines = [];
      let currentTokens = [];

      function flush() {
        const text = currentTokens.map(t => t.text).join('').replace(/\r/g, '');
        rawLines.push({ text, tokens: currentTokens });
        currentTokens = [];
      }

      function walk(node, currentRefId = null) {
        if (node.nodeType === 3) {
          const val = node.nodeValue;
          if (!val) return;
          const parts = val.split('\n');
          for (let i = 0; i < parts.length; i++) {
            if (parts[i]) currentTokens.push({ text: parts[i], refId: currentRefId });
            if (i < parts.length - 1) flush();
          }
          return;
        }
        if (node.nodeType !== 1) return;
        if (['SCRIPT', 'STYLE', 'BUTTON', 'SVG'].includes(node.tagName)) return;
        if (node.tagName === 'BR') {
          flush();
          return;
        }
        if (node.matches('[data-exclude-from-selection="true"], [aria-hidden="true"]')) return;

        let refId = currentRefId;
        if (node.tagName === 'A') {
          const href = node.getAttribute('href') || '';
          const match = href.match(/\b(?:referents|annotations)?\/?(\d+)\b/);
          if (match) refId = match[1];
        }

        for (const child of node.childNodes) walk(child, refId);

        if (['P', 'DIV'].includes(node.tagName)) flush();
      }

      for (const c of containers) {
        walk(c);
        flush();
      }

      const lines = [];
      let prevEmpty = true;
      for (const line of rawLines) {
        const empty = !line.text.trim();
        if (empty && prevEmpty) continue;
        lines.push(line);
        prevEmpty = empty;
      }
      while (lines.length && !lines[lines.length - 1].text.trim()) lines.pop();

      return {
        lines,
        fullText: lines.map(l => l.text).join('\n')
      };
    } catch (e) {
      return null;
    }
  }
};

const VKLS = {
  lineKey(text) {
    return String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  },
  section(text) {
    return /^\s*\[[^\]]+\]\s*$/.test(text);
  },
  parseLrc(value) {
    if (typeof value !== 'string' || value.length > 250000) return [];
    if ([...value.matchAll(/\[offset:([^\]]*)\]/gi)].some(match => !/^[+-]?0+$/.test(match[1].trim()))) return [];
    const result = [];
    for (const raw of value.split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
      if (!tags.length) continue;
      const text = raw.replace(/\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:[0-5]\d(?:\.\d{1,3})?>/g, '').trim();
      for (const tag of tags) {
        result.push({
          time: Number(tag[1]) * 60 + Number(tag[2]) + Number('0.' + (tag[3] || '0')),
          text
        });
      }
    }
    return result.sort((a, b) => a.time - b.time).slice(0, 1500);
  },
  lineSimilarity(a, b) {
    if (a === b) return 1;
    if (!a || !b) return 0;
    const left = new Set(a.split(' '));
    const right = new Set(b.split(' '));
    let common = 0;
    for (const word of left) if (right.has(word)) common++;
    return (2 * common) / (left.size + right.size);
  },
  alignLyrics(lyrics, lrc) {
    const lines = String(lyrics || '').split('\n');
    const sung = lines.map((text, index) => ({ index, key: VKLS.section(text) ? '' : VKLS.lineKey(text) })).filter(line => line.key);
    const timeline = VKLS.parseLrc(lrc);
    const timed = timeline.map((line, index) => ({ index, key: VKLS.section(line.text) ? '' : VKLS.lineKey(line.text) })).filter(line => line.key);
    const n = sung.length;
    const m = timed.length;
    if (n < 2 || m < 2 || n > 800 || m > 800) return null;
    const width = m + 1;
    const dp = new Float32Array((n + 1) * width);
    const scores = new Float32Array(n * m);
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const score = VKLS.lineSimilarity(sung[i - 1].key, timed[j - 1].key);
        scores[(i - 1) * m + j - 1] = score;
        dp[i * width + j] = Math.max(
          dp[(i - 1) * width + j],
          dp[i * width + j - 1],
          score >= 0.78 ? dp[(i - 1) * width + j - 1] + score : 0
        );
      }
    }
    const events = timeline.map(line => ({ time: line.time, line: -1 }));
    let i = n;
    let j = m;
    let matched = 0;
    while (i > 0 && j > 0) {
      const score = scores[(i - 1) * m + j - 1];
      if (score >= 0.78 && Math.abs(dp[i * width + j] - dp[(i - 1) * width + j - 1] - score) < 0.001) {
        events[timed[j - 1].index].line = sung[i - 1].index;
        matched++;
        i--;
        j--;
      } else if (dp[(i - 1) * width + j] >= dp[i * width + j - 1]) {
        i--;
      } else {
        j--;
      }
    }
    if (matched < 2 || matched / n < 0.72 || matched / m < 0.65) return null;
    return { lines, events, coverage: matched / n };
  },
  activeLines(events, position) {
    if (!events || !events.length || !Number.isFinite(position) || position < 0) return [];
    if (position < events[0].time) return [];
    let left = 0;
    let right = events.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (events[mid].time <= position) left = mid + 1;
      else right = mid;
    }
    if (!left) return [];
    const time = events[left - 1].time;
    const result = [];
    for (let index = left - 1; index >= 0 && events[index].time === time; index--) {
      if (events[index].line >= 0) result.push(events[index].line);
    }
    return [...new Set(result)].sort((a, b) => a - b);
  }
};

let savedGeniusFont = 14;
try {
  const sf = localStorage.getItem('zalupify_lyrics_fontsize');
  if (sf) savedGeniusFont = Math.min(26, Math.max(12, parseInt(sf, 10) || 14));
} catch (e) { }

let savedGeniusSync = true;
try {
  const ss = localStorage.getItem('zalupify_lyrics_sync');
  if (ss !== null) savedGeniusSync = (ss === 'true');
} catch (e) { }

const vkGeniusState = {
  selectedTab: 'original',
  syncEnabled: savedGeniusSync,
  fontSize: savedGeniusFont,
  loadedSignature: '',
  loadingSignature: '',
  loadedLyrics: null,
  alignment: null,
  lineNodes: [],
  lyricsNode: null,
  activeKey: '',
  manualScrollUntil: 0,
  loading: false,
  reqToken: 0,
  rawBass: 0,
  rawEnergy: 0,
  smoothBass: 0,
  smoothEnergy: 0,
  animFrameId: null,
  phase: 0,
  cache: new Map()
};

function updateGeniusAccentColor(coverUrl) {
  const panel = document.getElementById('vk-genius-panel') || document.getElementById('vk-unified-lyrics-card');

  if (!coverUrl || !coverUrl.startsWith('http')) {
    if (panel) panel.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
    if (document.documentElement) {
      document.documentElement.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
      document.documentElement.style.setProperty('--vk-app-accent-rgb', '91, 179, 255');
    }
    return;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = coverUrl;

  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 16, 16);

      const imgData = ctx.getImageData(0, 0, 16, 16).data;
      let rTotal = 0, gTotal = 0, bTotal = 0, count = 0;

      for (let i = 0; i < imgData.length; i += 4) {
        const r = imgData[i];
        const g = imgData[i + 1];
        const b = imgData[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);

        // Игнорируем почти черные и грязно-серые пиксели, чтобы свечение оставалось выразительным
        if (max > 40 && (max - min) > 15) {
          rTotal += r;
          gTotal += g;
          bTotal += b;
          count++;
        }
      }

      let r = 91, g = 179, b = 255;
      if (count > 0) {
        r = Math.round(rTotal / count);
        g = Math.round(gTotal / count);
        b = Math.round(bTotal / count);

        // Слегка приподнимаем яркость, если средний цвет получился слишком темным
        const brightness = (r * 299 + g * 587 + b * 114) / 1000;
        if (brightness < 90) {
          const factor = 120 / (brightness || 1);
          r = Math.min(255, Math.round(r * factor));
          g = Math.min(255, Math.round(g * factor));
          b = Math.min(255, Math.round(b * factor));
        }
      }

      const p = document.getElementById('vk-genius-panel') || document.getElementById('vk-unified-lyrics-card');
      if (p) p.style.setProperty('--vk-genius-accent-rgb', `${r}, ${g}, ${b}`);
      if (document.documentElement) {
        document.documentElement.style.setProperty('--vk-genius-accent-rgb', `${r}, ${g}, ${b}`);
        document.documentElement.style.setProperty('--vk-app-accent-rgb', `${r}, ${g}, ${b}`);
      }
    } catch (e) {
      const p = document.getElementById('vk-genius-panel') || document.getElementById('vk-unified-lyrics-card');
      if (p) p.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
      if (document.documentElement) {
        document.documentElement.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
        document.documentElement.style.setProperty('--vk-app-accent-rgb', '91, 179, 255');
      }
    }
  };

  img.onerror = () => {
    const p = document.getElementById('vk-genius-panel') || document.getElementById('vk-unified-lyrics-card');
    if (p) p.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
    if (document.documentElement) {
      document.documentElement.style.setProperty('--vk-genius-accent-rgb', '91, 179, 255');
      document.documentElement.style.setProperty('--vk-app-accent-rgb', '91, 179, 255');
    }
  };
}

function mountOrUpdateGeniusLyrics(lyricsContainer, contentEl) {
  if (!lyricsContainer) return;

  const headerEl = lyricsContainer.querySelector(
    '[data-testid="audio-lyrics-header"], [data-testid*="header"], header, [class*="header" i], .audio_lyrics_header, .audio_lyrics_title_wrap'
  );
  if (!contentEl) {
    contentEl = lyricsContainer.querySelector(
      '[class*="styles__content"], [class*="MusicLyricsLayout__content"], [class*="Content"], [class*="content"]'
    );
  }

  // 1. Top bar: tabs & font controls
  let topBar = lyricsContainer.querySelector('#vk-lyrics-top-bar');
  if (!topBar) {
    topBar = document.createElement('div');
    topBar.id = 'vk-lyrics-top-bar';
    topBar.className = 'vk-lyrics-top-bar';
    topBar.style.setProperty('display', 'flex', 'important');
    topBar.style.setProperty('align-items', 'center', 'important');
    topBar.style.setProperty('justify-content', 'space-between', 'important');
    topBar.style.setProperty('padding', '2px 20px 8px 20px', 'important');
    topBar.style.setProperty('width', '100%', 'important');
    topBar.style.setProperty('box-sizing', 'border-box', 'important');
    topBar.style.setProperty('flex-shrink', '0', 'important');
    topBar.style.setProperty('z-index', '25', 'important');
    topBar.style.setProperty('user-select', 'none', 'important');
    topBar.style.setProperty('min-height', '38px', 'important');
    topBar.style.setProperty('position', 'relative', 'important');
    topBar.innerHTML = `
      <div class="vk-lyrics-tabs">
        <button id="vk-tab-original" class="vk-lyrics-tab ${vkGeniusState.selectedTab === 'original' ? 'active' : ''}" type="button"><span>Оригинал</span></button>
        <div class="vk-lyrics-split-tab ${vkGeniusState.selectedTab === 'genius' ? 'active' : ''}">
          <button id="vk-tab-genius" class="vk-lyrics-tab vk-tab-genius" type="button"><span>Genius</span></button>
          <button id="vk-tab-sync" class="vk-tab-sync" type="button" data-active="${vkGeniusState.syncEnabled ? 'true' : 'false'}" title="Синхронизация караоке (LRCLIB)">♪</button>
        </div>
      </div>
      <div class="vk-lyrics-font-ctrls">
        <button id="vk-font-minus" class="vk-font-btn" type="button" title="Уменьшить шрифт">A−</button>
        <span id="vk-font-value" class="vk-font-val">${vkGeniusState.fontSize}px</span>
        <button id="vk-font-plus" class="vk-font-btn" type="button" title="Увеличить шрифт">A+</button>
      </div>
    `;

    if (headerEl) {
      headerEl.after(topBar);
    } else if (contentEl) {
      contentEl.before(topBar);
    } else {
      lyricsContainer.prepend(topBar);
    }

    // Connect top bar events
    const origBtn = topBar.querySelector('#vk-tab-original');
    const genBtn = topBar.querySelector('#vk-tab-genius');
    const syncBtn = topBar.querySelector('#vk-tab-sync');
    const fontMinusBtn = topBar.querySelector('#vk-font-minus');
    const fontPlusBtn = topBar.querySelector('#vk-font-plus');

    if (origBtn) {
      origBtn.onclick = (e) => {
        e.stopPropagation();
        vkGeniusSelectTab('original', lyricsContainer, contentEl);
      };
    }
    if (genBtn) {
      genBtn.onclick = (e) => {
        e.stopPropagation();
        vkGeniusSelectTab('genius', lyricsContainer, contentEl);
      };
    }
    if (syncBtn) {
      syncBtn.onclick = (e) => {
        e.stopPropagation();
        vkGeniusState.syncEnabled = !vkGeniusState.syncEnabled;
        if (vkGeniusState.syncEnabled) {
          const existingAnnotation = document.querySelector('.vk-annotation-box');
          if (existingAnnotation) existingAnnotation.remove();
        }
        try { localStorage.setItem('zalupify_lyrics_sync', String(vkGeniusState.syncEnabled)); } catch (err) { }
        syncBtn.setAttribute('data-active', String(vkGeniusState.syncEnabled));
        updateSyncBtnStyle(syncBtn, splitTab);
        
        const contentHolder = document.getElementById('vk-genius-content');
        if (contentHolder && vkGeniusState.selectedTab === 'genius' && vkGeniusState.loadedLyrics) {
          vkGeniusRenderLyrics(vkGeniusState.loadedLyrics, contentHolder, vkGeniusState.alignment);
        }

        if (!vkGeniusState.syncEnabled) {
          if (vkGeniusState.lyricsNode) vkGeniusState.lyricsNode.classList.remove('following');
          for (const n of vkGeniusState.lineNodes) if (n) n.classList.remove('active');
          vkGeniusState.activeKey = '';
        } else {
          vkGeniusState.activeKey = '\0';
          vkGeniusOnTimeUpdate(currentTrack.currentTime, currentTrack.duration);
        }
      };
    }
    if (fontMinusBtn) {
      fontMinusBtn.onclick = (e) => {
        e.stopPropagation();
        vkGeniusState.fontSize = Math.max(12, vkGeniusState.fontSize - 1);
        try { localStorage.setItem('zalupify_lyrics_fontsize', String(vkGeniusState.fontSize)); } catch (err) { }
        const valEl = topBar.querySelector('#vk-font-value');
        if (valEl) valEl.textContent = `${vkGeniusState.fontSize}px`;
        const gPanel = lyricsContainer.querySelector('#vk-genius-panel');
        if (gPanel) gPanel.style.setProperty('--vk-genius-font-size', `${vkGeniusState.fontSize}px`);
      };
    }
    if (fontPlusBtn) {
      fontPlusBtn.onclick = (e) => {
        e.stopPropagation();
        vkGeniusState.fontSize = Math.min(26, vkGeniusState.fontSize + 1);
        try { localStorage.setItem('zalupify_lyrics_fontsize', String(vkGeniusState.fontSize)); } catch (err) { }
        const valEl = topBar.querySelector('#vk-font-value');
        if (valEl) valEl.textContent = `${vkGeniusState.fontSize}px`;
        const gPanel = lyricsContainer.querySelector('#vk-genius-panel');
        if (gPanel) gPanel.style.setProperty('--vk-genius-font-size', `${vkGeniusState.fontSize}px`);
      };
    }
  } else {
    if (headerEl && topBar.previousElementSibling !== headerEl) {
      headerEl.after(topBar);
    }
  }

  const origBtn = topBar.querySelector('#vk-tab-original');
  const splitTab = topBar.querySelector('.vk-lyrics-split-tab');
  const geniusBtn = splitTab ? splitTab.querySelector('.vk-tab-genius') : null;
  const syncBtn = topBar.querySelector('#vk-tab-sync');
  const fontVal = topBar.querySelector('#vk-font-value');
  if (origBtn) {
    origBtn.className = `vk-lyrics-tab ${vkGeniusState.selectedTab === 'original' ? 'active' : ''}`;
    if (vkGeniusState.selectedTab === 'original') {
      origBtn.style.setProperty('background', 'rgba(30, 85, 175, 0.32)', 'important');
      origBtn.style.setProperty('background-color', 'rgba(30, 85, 175, 0.32)', 'important');
      origBtn.style.setProperty('color', '#5bb3ff', 'important');
      origBtn.style.setProperty('border', '1px solid #4599FF', 'important');
      origBtn.style.setProperty('border-color', '#4599FF', 'important');
      origBtn.style.setProperty('box-shadow', '0 0 14px rgba(69, 153, 255, 0.55), inset 0 0 6px rgba(69, 153, 255, 0.3)', 'important');
      origBtn.style.setProperty('flex', '0 0 auto', 'important');
      origBtn.style.setProperty('width', 'auto', 'important');
      origBtn.style.setProperty('height', '28px', 'important');
      origBtn.style.setProperty('line-height', '28px', 'important');
      const s = origBtn.querySelector('span');
      if (s) s.style.setProperty('color', '#5bb3ff', 'important');
    } else {
      origBtn.style.setProperty('background', 'rgba(255, 255, 255, 0.10)', 'important');
      origBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.10)', 'important');
      origBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
      origBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.16)', 'important');
      origBtn.style.setProperty('border-color', 'rgba(255, 255, 255, 0.16)', 'important');
      origBtn.style.setProperty('box-shadow', 'none', 'important');
      origBtn.style.setProperty('flex', '0 0 auto', 'important');
      origBtn.style.setProperty('width', 'auto', 'important');
      origBtn.style.setProperty('height', '28px', 'important');
      origBtn.style.setProperty('line-height', '28px', 'important');
      const s = origBtn.querySelector('span');
      if (s) s.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
    }
  }
  if (splitTab) {
    splitTab.className = `vk-lyrics-split-tab ${vkGeniusState.selectedTab === 'genius' ? 'active' : ''}`;
    if (vkGeniusState.selectedTab === 'genius') {
      splitTab.style.setProperty('background', 'rgba(255, 214, 0, 0.16)', 'important');
      splitTab.style.setProperty('border', '1px solid #ffd600', 'important');
      splitTab.style.setProperty('border-color', '#ffd600', 'important');
      splitTab.style.setProperty('box-shadow', '0 0 14px rgba(255, 214, 0, 0.45), inset 0 0 6px rgba(255, 214, 0, 0.22)', 'important');
      if (geniusBtn) {
        geniusBtn.style.setProperty('background', 'transparent', 'important');
        geniusBtn.style.setProperty('color', '#ffd84d', 'important');
        const s = geniusBtn.querySelector('span');
        if (s) s.style.setProperty('color', '#ffd84d', 'important');
      }
    } else {
      splitTab.style.setProperty('background', 'rgba(255, 255, 255, 0.10)', 'important');
      splitTab.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.16)', 'important');
      splitTab.style.setProperty('border-color', 'rgba(255, 255, 255, 0.16)', 'important');
      splitTab.style.setProperty('box-shadow', 'none', 'important');
      if (geniusBtn) {
        geniusBtn.style.setProperty('background', 'transparent', 'important');
        geniusBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
        const s = geniusBtn.querySelector('span');
        if (s) s.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
      }
    }
  }
  if (syncBtn) {
    syncBtn.setAttribute('data-active', String(vkGeniusState.syncEnabled));
    updateSyncBtnStyle(syncBtn, splitTab);
  }
  if (fontVal) fontVal.textContent = `${vkGeniusState.fontSize}px`;

  if (!topBar.__hasLoggedMount) {
    topBar.__hasLoggedMount = true;
    try { ipcRenderer.send('app:log', 'INFO', '[Genius] Successfully mounted lyrics top bar into modal'); } catch (e) { }
  }

  // 2. Genius panel: sibling of contentEl inside lyricsContainer
  let geniusPanel = lyricsContainer.querySelector('#vk-genius-panel');
  if (!geniusPanel) {
    geniusPanel = document.createElement('div');
    geniusPanel.id = 'vk-genius-panel';
    geniusPanel.style.display = (vkGeniusState.selectedTab === 'genius') ? 'block' : 'none';
    geniusPanel.style.setProperty('--vk-genius-font-size', `${vkGeniusState.fontSize}px`);
    geniusPanel.innerHTML = `
      <div id="vk-genius-content"></div>
    `;
    if (contentEl) {
      contentEl.after(geniusPanel);
    } else {
      lyricsContainer.appendChild(geniusPanel);
    }

    const pauseFollow = () => { vkGeniusState.manualScrollUntil = performance.now() + 4500; };
    geniusPanel.addEventListener('wheel', pauseFollow, { passive: true });
    geniusPanel.addEventListener('touchstart', pauseFollow, { passive: true });
  }

  // 3. Aura strictly placed behind modal
  let aura = document.getElementById('vk-lyrics-modal-aura');
  if (!aura) {
    aura = document.createElement('div');
    aura.id = 'vk-lyrics-modal-aura';
    aura.className = 'vk-lyrics-modal-aura';
    aura.style.display = 'none';
  }

  // Find topmost ancestor inside document.body and place aura BEFORE it so it never overlays modal
  let topModalLayer = lyricsContainer;
  while (topModalLayer && topModalLayer.parentElement && topModalLayer.parentElement !== document.body) {
    topModalLayer = topModalLayer.parentElement;
  }
  if (topModalLayer && topModalLayer.parentElement === document.body) {
    if (aura.nextSibling !== topModalLayer) {
      document.body.insertBefore(aura, topModalLayer);
    }
  } else if (!aura.parentElement) {
    document.body.prepend(aura);
  }

  if (vkGeniusState.selectedTab === 'genius') {
    lyricsContainer.classList.add('vk-genius-active');
    if (contentEl) contentEl.style.setProperty('display', 'none', 'important');
    if (geniusPanel) geniusPanel.style.setProperty('display', 'block', 'important');

    const rect = lyricsContainer.getBoundingClientRect();
    aura.style.display = 'block';
    aura.style.top = `${Math.floor(rect.top - 80)}px`;
    aura.style.left = `${Math.floor(rect.left - 80)}px`;
    aura.style.width = `${Math.ceil(rect.width + 160)}px`;
    aura.style.height = `${Math.ceil(rect.height + 160)}px`;
    if (currentTrack.coverUrl) {
      aura.style.backgroundImage = `url("${currentTrack.coverUrl}")`;
      updateGeniusAccentColor(currentTrack.coverUrl);
    }
    aura.setAttribute('data-paused', String(!currentTrack.isPlaying));

    const signature = `${(currentTrack.artist || '').trim()} - ${(currentTrack.title || '').trim()}`;
    const contentHolder = geniusPanel ? geniusPanel.querySelector('#vk-genius-content') : null;
    const hasRendered = contentHolder && contentHolder.querySelector('.vk-genius-lyrics');
    if (geniusPanel && !vkGeniusState.loading && (!hasRendered || vkGeniusState.loadedSignature !== signature)) {
      vkGeniusLoadLyrics(geniusPanel);
    }
  } else {
    lyricsContainer.classList.remove('vk-genius-active');
    if (contentEl) contentEl.style.removeProperty('display');
    if (geniusPanel) geniusPanel.style.setProperty('display', 'none', 'important');
    aura.style.display = 'none';
  }
  // Запуск постоянного рендера ауры при активном табе Genius
  if (vkGeniusState.selectedTab === 'genius' && !vkGeniusState.animFrameId) {
    const loop = () => {
      if (vkGeniusState.selectedTab === 'genius') {
        vkGeniusOnTimeUpdate(currentTrack.currentTime, currentTrack.duration);
        vkGeniusState.animFrameId = requestAnimationFrame(loop);
      } else {
        vkGeniusState.animFrameId = null;
      }
    };
    vkGeniusState.animFrameId = requestAnimationFrame(loop);
  }
}

function updateSyncBtnStyle(syncBtn, splitTab) {
  if (!syncBtn) return;
  const isSplitActive = splitTab && splitTab.classList.contains('active');
  const isSyncOn = vkGeniusState.syncEnabled;
  if (isSplitActive) {
    if (isSyncOn) {
      syncBtn.style.setProperty('background', 'rgba(255, 216, 77, 0.25)', 'important');
      syncBtn.style.setProperty('color', '#ffd84d', 'important');
      syncBtn.style.setProperty('border-left', '1px solid rgba(255, 214, 0, 0.35)', 'important');
      syncBtn.style.setProperty('text-shadow', '0 0 8px rgba(255, 216, 77, 0.6)', 'important');
    } else {
      syncBtn.style.setProperty('background', 'rgba(0, 0, 0, 0.20)', 'important');
      syncBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.4)', 'important');
      syncBtn.style.setProperty('border-left', '1px solid rgba(255, 214, 0, 0.25)', 'important');
      syncBtn.style.setProperty('text-shadow', 'none', 'important');
    }
  } else {
    if (isSyncOn) {
      syncBtn.style.setProperty('background', 'rgba(255, 216, 77, 0.16)', 'important');
      syncBtn.style.setProperty('color', '#ffd84d', 'important');
      syncBtn.style.setProperty('border-left', '1px solid rgba(255, 255, 255, 0.14)', 'important');
      syncBtn.style.setProperty('text-shadow', '0 0 8px rgba(255, 216, 77, 0.6)', 'important');
    } else {
      syncBtn.style.setProperty('background', 'transparent', 'important');
      syncBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.35)', 'important');
      syncBtn.style.setProperty('border-left', '1px solid rgba(255, 255, 255, 0.14)', 'important');
      syncBtn.style.setProperty('text-shadow', 'none', 'important');
    }
  }
}

function vkGeniusSelectTab(tab, lyricsContainer, contentEl) {
  vkGeniusState.selectedTab = tab;
  if (!contentEl) {
    contentEl = lyricsContainer.querySelector(
      '[class*="styles__content"], [class*="MusicLyricsLayout__content"], [class*="Content"], [class*="content"]'
    );
  }
  const originalBtn = lyricsContainer.querySelector('#vk-tab-original');
  const splitTab = lyricsContainer.querySelector('.vk-lyrics-split-tab');
  const geniusBtn = splitTab ? splitTab.querySelector('.vk-tab-genius') : null;
  const syncBtn = splitTab ? splitTab.querySelector('#vk-tab-sync') : null;
  const geniusPanel = lyricsContainer.querySelector('#vk-genius-panel');
  const aura = document.getElementById('vk-lyrics-modal-aura');

  if (tab === 'original') {
    lyricsContainer.classList.remove('vk-genius-active');
    if (originalBtn) {
      originalBtn.classList.add('active');
      originalBtn.style.setProperty('background', 'rgba(30, 85, 175, 0.32)', 'important');
      originalBtn.style.setProperty('background-color', 'rgba(30, 85, 175, 0.32)', 'important');
      originalBtn.style.setProperty('color', '#5bb3ff', 'important');
      originalBtn.style.setProperty('border', '1px solid #4599FF', 'important');
      originalBtn.style.setProperty('border-color', '#4599FF', 'important');
      originalBtn.style.setProperty('box-shadow', '0 0 14px rgba(69, 153, 255, 0.55), inset 0 0 6px rgba(69, 153, 255, 0.3)', 'important');
      originalBtn.style.setProperty('flex', '0 0 auto', 'important');
      originalBtn.style.setProperty('width', 'auto', 'important');
      originalBtn.style.setProperty('height', '28px', 'important');
      originalBtn.style.setProperty('line-height', '28px', 'important');
      const s = originalBtn.querySelector('span');
      if (s) s.style.setProperty('color', '#5bb3ff', 'important');
    }
    if (splitTab) {
      splitTab.classList.remove('active');
      splitTab.style.setProperty('background', 'rgba(255, 255, 255, 0.10)', 'important');
      splitTab.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.16)', 'important');
      splitTab.style.setProperty('border-color', 'rgba(255, 255, 255, 0.16)', 'important');
      splitTab.style.setProperty('box-shadow', 'none', 'important');
    }
    if (geniusBtn) {
      geniusBtn.style.setProperty('background', 'transparent', 'important');
      geniusBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
      const s = geniusBtn.querySelector('span');
      if (s) s.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
    }
    if (syncBtn) updateSyncBtnStyle(syncBtn, splitTab);
    if (contentEl) contentEl.style.removeProperty('display');
    if (geniusPanel) geniusPanel.style.setProperty('display', 'none', 'important');
    if (aura) aura.style.display = 'none';
  } else {
    lyricsContainer.classList.add('vk-genius-active');
    if (originalBtn) {
      originalBtn.classList.remove('active');
      originalBtn.style.setProperty('background', 'rgba(255, 255, 255, 0.10)', 'important');
      originalBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.10)', 'important');
      originalBtn.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
      originalBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.16)', 'important');
      originalBtn.style.setProperty('border-color', 'rgba(255, 255, 255, 0.16)', 'important');
      originalBtn.style.setProperty('box-shadow', 'none', 'important');
      originalBtn.style.setProperty('flex', '0 0 auto', 'important');
      originalBtn.style.setProperty('width', 'auto', 'important');
      originalBtn.style.setProperty('height', '28px', 'important');
      originalBtn.style.setProperty('line-height', '28px', 'important');
      const s = originalBtn.querySelector('span');
      if (s) s.style.setProperty('color', 'rgba(255, 255, 255, 0.85)', 'important');
    }
    if (splitTab) {
      splitTab.classList.add('active');
      splitTab.style.setProperty('background', 'rgba(255, 214, 0, 0.16)', 'important');
      splitTab.style.setProperty('border', '1px solid #ffd600', 'important');
      splitTab.style.setProperty('border-color', '#ffd600', 'important');
      splitTab.style.setProperty('box-shadow', '0 0 14px rgba(255, 214, 0, 0.45), inset 0 0 6px rgba(255, 214, 0, 0.22)', 'important');
    }
    if (geniusBtn) {
      geniusBtn.style.setProperty('background', 'transparent', 'important');
      geniusBtn.style.setProperty('color', '#ffd84d', 'important');
      const s = geniusBtn.querySelector('span');
      if (s) s.style.setProperty('color', '#ffd84d', 'important');
    }
    if (syncBtn) updateSyncBtnStyle(syncBtn, splitTab);
    if (contentEl) contentEl.style.setProperty('display', 'none', 'important');
    if (geniusPanel) geniusPanel.style.setProperty('display', 'block', 'important');

    if (aura) {
      const rect = lyricsContainer.getBoundingClientRect();
      aura.style.display = 'block';
      aura.style.top = `${Math.floor(rect.top - 80)}px`;
      aura.style.left = `${Math.floor(rect.left - 80)}px`;
      aura.style.width = `${Math.ceil(rect.width + 160)}px`;
      aura.style.height = `${Math.ceil(rect.height + 160)}px`;
      if (currentTrack.coverUrl) {
        aura.style.backgroundImage = `url("${currentTrack.coverUrl}")`;
        updateGeniusAccentColor(currentTrack.coverUrl);
      }
      aura.setAttribute('data-paused', String(!currentTrack.isPlaying));
    }

    const signature = `${(currentTrack.artist || '').trim()} - ${(currentTrack.title || '').trim()}`;
    const contentHolder = geniusPanel ? geniusPanel.querySelector('#vk-genius-content') : null;
    const hasRendered = contentHolder && contentHolder.querySelector('.vk-genius-lyrics');
    if (geniusPanel && !vkGeniusState.loading && (!hasRendered || vkGeniusState.loadedSignature !== signature)) {
      vkGeniusLoadLyrics(geniusPanel);
    } else if (vkGeniusState.alignment && vkGeniusState.syncEnabled) {
      vkGeniusState.activeKey = '\0';
      vkGeniusOnTimeUpdate(currentTrack.currentTime, currentTrack.duration);
    }
  }
}

async function vkGeniusLoadLyrics(panelOrContent) {
  let geniusPanel = panelOrContent ? (panelOrContent.id === 'vk-genius-panel' ? panelOrContent : panelOrContent.querySelector('#vk-genius-panel')) : null;
  if (!geniusPanel) geniusPanel = document.getElementById('vk-genius-panel');
  if (!geniusPanel) return;
  const contentHolder = geniusPanel.querySelector('#vk-genius-content');
  if (!contentHolder) return;

  const track = {
    title: (currentTrack.title || '').trim(),
    artist: (currentTrack.artist || '').trim(),
    duration: Number(currentTrack.duration) || 0
  };

  if (!track.title) {
    const modalTitle = document.querySelector('[data-testid="audio-lyrics-header-title"], [class*="audio-lyrics-header-title"]');
    if (modalTitle) track.title = (modalTitle.textContent || '').trim();
  }
  if (!track.artist) {
    const modalAuthor = document.querySelector('[data-testid="audio-lyrics-header-author"], [class*="audio-lyrics-header-author"]');
    if (modalAuthor) track.artist = (modalAuthor.textContent || '').trim();
  }

  if (!track.title) {
    contentHolder.innerHTML = `
      <div class="vk-genius-status">
        <p>Не удалось определить песню</p>
        <span class="vk-detail">VK ещё не загрузил информацию о текущем треке</span>
      </div>
    `;
    return;
  }

  const signature = `${track.artist} - ${track.title}`;
  if (vkGeniusState.loading && vkGeniusState.loadingSignature === signature) return;

  const alreadyRendered = contentHolder.querySelector('.vk-genius-lyrics');
  if (vkGeniusState.loadedSignature === signature && vkGeniusState.loadedLyrics) {
    if (alreadyRendered) return;
    vkGeniusRenderLyrics(vkGeniusState.loadedLyrics, contentHolder, vkGeniusState.alignment);
    return;
  }

  if (vkGeniusState.cache.has(signature)) {
    const cached = vkGeniusState.cache.get(signature);
    vkGeniusState.loadedSignature = signature;
    vkGeniusState.loadedLyrics = cached.lyrics;
    vkGeniusState.alignment = cached.alignment;
    vkGeniusRenderLyrics(cached.lyrics, contentHolder, cached.alignment);
    return;
  }

  const token = ++vkGeniusState.reqToken;
  vkGeniusState.loading = true;
  vkGeniusState.loadingSignature = signature;
  vkGeniusState.alignment = null;
  vkGeniusState.lineNodes = [];
  vkGeniusState.activeKey = '';

  contentHolder.innerHTML = `
    <div class="vk-genius-status">
      <div class="vk-genius-spinner"></div>
      <p>Загружаем текст с Genius…</p>
      <span class="vk-detail">${track.artist ? track.artist + ' — ' : ''}${track.title}</span>
    </div>
  `;

  try {
    const query = [track.artist, track.title].filter(Boolean).join(' ');
    const searchRes = await ipcRenderer.invoke('genius:search', { query, title: track.title, artist: track.artist });
    if (token !== vkGeniusState.reqToken) return;

    if (!searchRes || !searchRes.ok || !searchRes.songs || !searchRes.songs.length) {
      contentHolder.innerHTML = `
        <div class="vk-genius-status">
          <p>Текст песни не найден на Genius</p>
          <a class="vk-genius-search-link" target="_blank" rel="noopener noreferrer" href="${VKLG.searchUrl(query)}">Искать на Genius.com ↗</a>
        </div>
      `;
      return;
    }

    const matches = VKLG.matchingSongs(searchRes.songs, track);
    if (!matches.length) {
      contentHolder.innerHTML = `
        <div class="vk-genius-status">
          <p>Текст песни не найден на Genius</p>
          <a class="vk-genius-search-link" target="_blank" rel="noopener noreferrer" href="${VKLG.searchUrl(query)}">Искать на Genius.com ↗</a>
        </div>
      `;
      return;
    }

    let parsed = null;
    for (const song of matches.slice(0, 2)) {
      const lyricRes = await ipcRenderer.invoke('genius:lyrics', {
        url: song.url,
        title: song.title || track.title,
        artist: song.artist || track.artist
      });
      if (token !== vkGeniusState.reqToken) return;
      if (lyricRes && lyricRes.ok && lyricRes.html) {
        parsed = VKLG.extractLyrics(lyricRes.html);
        if (parsed && parsed.lines && parsed.lines.length) {
          break;
        }
      }
    }

    if (!parsed) {
      contentHolder.innerHTML = `
        <div class="vk-genius-status">
          <p>Не удалось извлечь текст с Genius</p>
          <a class="vk-genius-search-link" target="_blank" rel="noopener noreferrer" href="${VKLG.searchUrl(query)}">Открыть на Genius.com ↗</a>
        </div>
      `;
      return;
    }

    vkGeniusState.loadedSignature = signature;
    vkGeniusState.loadedLyrics = parsed;

    vkGeniusRenderLyrics(parsed, contentHolder, null);

    const syncRes = await ipcRenderer.invoke('genius:sync', {
      title: track.title,
      artist: track.artist,
      duration: track.duration
    });
    if (token !== vkGeniusState.reqToken) return;

    let bestAlignment = null;
    if (syncRes && syncRes.ok && syncRes.candidates) {
      for (const cand of syncRes.candidates) {
        const aligned = VKLS.alignLyrics(parsed.fullText, cand.lrc);
        if (aligned && (!bestAlignment || aligned.coverage > bestAlignment.coverage)) {
          bestAlignment = aligned;
        }
      }
    }

    vkGeniusState.alignment = bestAlignment;
    vkGeniusState.cache.set(signature, { lyrics: parsed, alignment: bestAlignment });

    const syncBadge = contentHolder.querySelector('.vk-genius-sync-badge');
    if (syncBadge) {
      if (bestAlignment) {
        syncBadge.textContent = 'Синхронизация строк · LRCLIB';
        syncBadge.style.color = '#5bb3ff';
      } else {
        syncBadge.textContent = 'Синхронизация для этой версии недоступна';
        syncBadge.style.color = 'rgba(255, 255, 255, 0.45)';
      }
    }

    if (vkGeniusState.syncEnabled) {
      vkGeniusOnTimeUpdate(currentTrack.currentTime, currentTrack.duration);
    }
  } catch (err) {
    if (token === vkGeniusState.reqToken) {
      contentHolder.innerHTML = `
        <div class="vk-genius-status">
          <p>Ошибка загрузки Genius</p>
          <span class="vk-detail">${(err && err.message) || 'Попробуйте позже'}</span>
        </div>
      `;
    }
  } finally {
    if (token === vkGeniusState.reqToken) {
      vkGeniusState.loading = false;
      vkGeniusState.loadingSignature = '';
    }
  }
}

function vkGeniusRenderLyrics(parsed, contentHolder, alignment) {
  contentHolder.innerHTML = '';
  vkGeniusState.activeKey = '\0';
  const lyricsDiv = document.createElement('div');
  lyricsDiv.className = 'vk-genius-lyrics' + (vkGeniusState.alignment && vkGeniusState.syncEnabled ? ' following' : '');
  vkGeniusState.lyricsNode = lyricsDiv;
  vkGeniusState.lineNodes = new Array(parsed.lines.length);

  const lines = parsed.lines;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const isEntireAnnotated = line.tokens?.length && line.tokens.every(t => t.refId && t.refId === line.tokens[0].refId);

    if (isEntireAnnotated && !vkGeniusState.syncEnabled) {
      const refId = line.tokens[0].refId;
      let j = i;
      while (j < lines.length && lines[j].tokens?.length && lines[j].tokens.every(t => t.refId === refId)) {
        j++;
      }

      const group = document.createElement('div');
      group.className = 'vk-annotation-group';
      group.dataset.refId = refId;
      group.addEventListener('click', (e) => {
        if (e.target.closest('.vk-annotation-box')) return;
        e.stopPropagation();
        vkGeniusShowAnnotation(refId, group);
      });

      for (let k = i; k < j; k++) {
        const lineEl = document.createElement('div');
        lineEl.className = 'vk-lyric-line';
        lineEl.dataset.lineIndex = String(k);
        lineEl.appendChild(vkGeniusRenderTokens(lines[k].tokens, false));
        group.appendChild(lineEl);
        vkGeniusState.lineNodes[k] = lineEl;
      }

      lyricsDiv.appendChild(group);
      i = j;
    } else {
      const lineEl = document.createElement('div');
      lineEl.className = 'vk-lyric-line';
      lineEl.dataset.lineIndex = String(i);

      if (line.tokens && line.tokens.length) {
        lineEl.appendChild(vkGeniusRenderTokens(line.tokens, true));
      } else {
        lineEl.innerHTML = '&nbsp;';
      }

      const lineIdx = i;
      lineEl.addEventListener('click', (e) => {
        if (!vkGeniusState.syncEnabled && e.target.closest('.vk-annotated-inline, .vk-annotation-box, .vk-annotation-group')) {
          return;
        }
        if (vkGeniusState.alignment) {
          const ev = vkGeniusState.alignment.events.find(ev => ev.line === lineIdx);
          if (ev && typeof ev.time === 'number' && ev.time >= 0) {
            e.stopPropagation();
            const dur = (Number.isFinite(currentTrack.duration) && currentTrack.duration > 0)
              ? currentTrack.duration
              : 0;
            const progress = dur > 0 ? Math.max(0, Math.min(1, ev.time / dur)) : 0;

            // Обновляем текущее состояние трека и прогресс-бар в модалке
            currentTrack.currentTime = ev.time;
            updateLyricsProgressBar(ev.time, dur);

            // Отправляем time и progress для нативного аудио и плеера VK
            sendCommandToPage('seek', { time: ev.time, progress: progress });
            sendTrackUpdate(true);
            try { vkGeniusOnTimeUpdate(ev.time, dur); } catch (err) {}
          }
        }
      });

      lyricsDiv.appendChild(lineEl);
      vkGeniusState.lineNodes[i] = lineEl;
      i++;
    }
  }

  contentHolder.appendChild(lyricsDiv);

  const sourceDiv = document.createElement('div');
  sourceDiv.className = 'vk-genius-source';
  sourceDiv.innerHTML = `
    <span>Текст песни предоставлен Genius.com</span>
    <span class="vk-genius-sync-badge">${alignment ? 'Синхронизация строк · LRCLIB' : 'Ищем синхронизацию…'}</span>
  `;
  contentHolder.appendChild(sourceDiv);
}

function vkGeniusRenderTokens(tokens, allowInlineSpan) {
  const frag = document.createDocumentFragment();
  let currentSpan = null;
  let currentRef = null;

  for (const tok of tokens) {
    if (tok.refId && allowInlineSpan && !vkGeniusState.syncEnabled) {
      if (!currentSpan || currentRef !== tok.refId) {
        currentRef = tok.refId;
        const span = document.createElement('span');
        span.className = 'vk-annotated-inline';
        span.dataset.refId = tok.refId;
        const id = tok.refId;
        span.addEventListener('click', (e) => {
          e.stopPropagation();
          vkGeniusShowAnnotation(id, span);
        });
        currentSpan = span;
        frag.appendChild(span);
      }
      currentSpan.textContent += tok.text;
    } else {
      currentSpan = null;
      frag.appendChild(document.createTextNode(tok.text));
    }
  }
  return frag;
}

async function vkGeniusShowAnnotation(refId, anchorEl) {
  if (vkGeniusState.syncEnabled) return;
  const panel = document.getElementById('vk-genius-panel');
  if (!panel) return;
  const existing = panel.querySelector('.vk-annotation-box');
  if (existing) {
    const isSame = existing.previousElementSibling === anchorEl || existing.parentElement === anchorEl;
    existing.remove();
    if (isSame) return;
  }

  const box = document.createElement('div');
  box.className = 'vk-annotation-box';
  box.innerHTML = `
    <div class="vk-annotation-header">
      <span>ПОЯСНЕНИЕ GENIUS</span>
    </div>
    <button class="vk-annotation-x-btn" type="button" title="Закрыть" aria-label="Закрыть">✕</button>
    <div class="vk-annotation-content" style="color:#f0f3f8!important;white-space:pre-wrap!important;word-break:break-word!important;min-height:18px!important;display:block!important;font-size:13px!important;line-height:1.45!important;margin:0!important;padding:0!important;text-align:left!important;">Загрузка пояснения…</div>
  `;

  const xBtn = box.querySelector('.vk-annotation-x-btn');
  if (xBtn) {
    xBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      box.remove();
    });
  }

  const anchor = anchorEl.closest('.vk-annotation-group') || anchorEl.closest('.vk-lyric-line') || anchorEl;
  anchor.after(box);

  try {
    const res = await ipcRenderer.invoke('genius:annotation', { id: refId });
    const contentNode = box.querySelector('.vk-annotation-content');
    if (contentNode) {
      if (res && res.ok && res.annotation) {
        contentNode.textContent = res.annotation;
      } else {
        contentNode.textContent = (res && res.error) ? `Ошибка: ${res.error}` : 'Пояснение к этой строке отсутствует на Genius.';
      }
    }
  } catch (err) {
    const contentNode = box.querySelector('.vk-annotation-content');
    if (contentNode) {
      contentNode.textContent = 'Не удалось загрузить пояснение Genius.';
    }
  }
}

function vkGeniusOnTimeUpdate(currentTime, duration) {
  if (vkGeniusState.selectedTab !== 'genius') return;

  const aura = document.getElementById('vk-lyrics-modal-aura');
  if (aura && aura.style.display !== 'none') {
    const isPlaying = currentTrack.isPlaying;
    aura.setAttribute('data-paused', String(!isPlaying));

    if (isPlaying) {
      const targetBass = vkGeniusState.rawBass || 0;
      vkGeniusState.smoothBass = (vkGeniusState.smoothBass || 0) * 0.85 + targetBass * 0.15;

      const bass = vkGeniusState.smoothBass;
      const pulseOpacity = 0.24 + bass * 0.16;
      const pulseBlur = 65 + Math.round(bass * 15);

      aura.style.opacity = pulseOpacity.toFixed(3);
      aura.style.filter = `blur(${pulseBlur}px) saturate(180%) brightness(0.95)`;
    } else {
      aura.style.opacity = '0.14';
      aura.style.filter = 'blur(75px) saturate(140%) brightness(0.8)';
    }
  }

  if (!vkGeniusState.alignment || !vkGeniusState.syncEnabled || !vkGeniusState.lyricsNode) return;

  const valid = Number.isFinite(currentTime) && currentTime >= 0 && currentTime < 900;
  const active = valid ? VKLS.activeLines(vkGeniusState.alignment.events, currentTime) : [];
  const key = active.join(',');

  vkGeniusState.lyricsNode.classList.toggle('following', active.length > 0);

  if (key !== vkGeniusState.activeKey) {
    for (const node of vkGeniusState.lineNodes) {
      if (node) node.classList.remove('active');
    }
    for (const idx of active) {
      if (vkGeniusState.lineNodes[idx]) {
        vkGeniusState.lineNodes[idx].classList.add('active');
      }
    }
    vkGeniusState.activeKey = key;

    if (active.length > 0 && performance.now() >= vkGeniusState.manualScrollUntil) {
      const activeLineEl = vkGeniusState.lineNodes[active[0]];
      const scrollContainer = document.getElementById('vk-genius-panel') || document.querySelector(
        '#vk-unified-lyrics-card [class*="styles__content"], #vk-unified-lyrics-card [class*="MusicLyricsLayout__content"]'
      );
      if (activeLineEl && scrollContainer) {
        const viewRect = scrollContainer.getBoundingClientRect();
        const lineRect = activeLineEl.getBoundingClientRect();
        if (lineRect.top < viewRect.top + scrollContainer.clientHeight * 0.22 || lineRect.bottom > viewRect.top + scrollContainer.clientHeight * 0.68) {
          const targetTop = Math.max(0, Math.min(scrollContainer.scrollHeight - scrollContainer.clientHeight, scrollContainer.scrollTop + lineRect.top - viewRect.top - scrollContainer.clientHeight * 0.38));
          scrollContainer.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
      }
    }
  }
}

function vkGeniusStartVisualizer() { }
function vkGeniusStopVisualizer() { }

function vkGeniusOnTrackChanged() {
  vkGeniusState.alignment = null;
  vkGeniusState.activeKey = '';
  vkGeniusState.lineNodes = [];
  vkGeniusState.loading = false;
  vkGeniusState.loadingSignature = '';

  if (currentTrack.coverUrl) {
    updateGeniusAccentColor(currentTrack.coverUrl);
  }

  const lyricsCard = document.getElementById('vk-unified-lyrics-card');
  if (lyricsCard && vkGeniusState.selectedTab === 'genius') {
    const contentEl = lyricsCard.querySelector(
      '[class*="styles__content"], [class*="MusicLyricsLayout__content"], [class*="Content"], [class*="content"]'
    );
    if (contentEl) {
      vkGeniusLoadLyrics(contentEl);
    }
  }
}

function vkGeniusOnLyricsModalClosed() {
  vkGeniusStopVisualizer();
  const aura = document.getElementById('vk-lyrics-modal-aura');
  if (aura) aura.style.display = 'none';
  const existingAnnotation = document.querySelector('.vk-annotation-box');
  if (existingAnnotation) existingAnnotation.remove();
  if (vkGeniusState.animFrameId) {
    cancelAnimationFrame(vkGeniusState.animFrameId);
    vkGeniusState.animFrameId = null;
  }
}

// Unified iOS 18 Glassmorphism Lyrics Modal Controller
function unifyLyricsModal() {
  try {
    // 1. Remove rogue backdrop if present
    const rogueBackdrop = document.getElementById('vk-unified-lyrics-backdrop');
    if (rogueBackdrop) rogueBackdrop.remove();

    // 2. Locate card container (Modern VK: .vkitInternalModalBox or [class*="MusicLyricsLayout"])
    let lyricsContainer = document.querySelector(
      '[data-testid="audio-lyrics-modal"], ' +
      '.vkitInternalModalBox:has([data-testid="audio_lyrics_player"]), ' +
      '.vkitInternalModalBox:has([data-testid*="lyrics"]), ' +
      '.vkitInternalModalBox:has([class*="MusicLyricsLayout"]), ' +
      '.vkitInternalModalBox:has([class*="MusicLyricsPlayer"]), ' +
      '.vkitInternalModalBox:has([class*="MusicLyrics"]), ' +
      '.vkitInternalModalBox:has([class*="lyrics" i])'
    );

    if (!lyricsContainer) {
      const anyLyrics = document.querySelector('[class*="MusicLyricsLayout"], [class*="MusicLyricsPlayer"], [class*="MusicLyrics"]');
      if (anyLyrics) {
        lyricsContainer = anyLyrics.closest('.vkitInternalModalBox, [class*="InternalModalBox"], [role="dialog"]');
      }
    }

    if (!lyricsContainer) {
      const cardSelectors = [
        '#vk-unified-lyrics-card',
        '.AudioLyricsLayer__in',
        '.AudioLyricsLayer__container',
        '.AudioLyricsLayer__content_wrap',
        '.AudioLyricsModal__in',
        '.AudioLyricsModal__container',
        '.audio_lyrics_wrap',
        '.audio_lyrics_container',
        '.AudioLyrics:not([class*="__"]):not([class*="Layer"])',
        '.AudioLyricsModal:not([class*="__"])'
      ];
      for (const sel of cardSelectors) {
        const el = document.querySelector(sel);
        if (el && (el.offsetWidth > 0 || el.offsetHeight > 0)) {
          lyricsContainer = el;
          break;
        }
      }
    }

    if (!lyricsContainer) return;

    lyricsContainer.id = 'vk-unified-lyrics-card';

    // 1. Locate Content area early
    let contentEl = lyricsContainer.querySelector(
      '[class*="styles__content"], [class*="MusicLyricsLayout__content"], [class*="Content"], [class*="content"]'
    );

    // 2. Mount or update Genius Lyrics & top bar IMMEDIATELY (guaranteed execution)
    try {
      mountOrUpdateGeniusLyrics(lyricsContainer, contentEl);
    } catch (err) {
      console.error('[Genius Mount Error]:', err);
      try { ipcRenderer.send('app:log', 'ERROR', '[Genius Mount Error]: ' + (err ? err.stack || err.message : err)); } catch (e) { }
    }

    // Log DOM structure to logs.txt
    if (!window.__hasLoggedLyricsDom) {
      window.__hasLoggedLyricsDom = true;
      try {
        ipcRenderer.send('app:log', 'INFO', 'LYRICS_DOM_OUTER: ' + lyricsContainer.outerHTML);
        console.log('LYRICS_DOM_OUTER:', lyricsContainer.outerHTML);
      } catch (e) { }
    }

    // Apply exact iOS 18 liquid glassmorphism matching reference image
    lyricsContainer.style.setProperty('width', '490px', 'important');
    lyricsContainer.style.setProperty('max-width', '90vw', 'important');
    lyricsContainer.style.setProperty('height', '640px', 'important');
    lyricsContainer.style.setProperty('max-height', '85vh', 'important');
    lyricsContainer.style.setProperty('min-height', '480px', 'important');
    lyricsContainer.style.setProperty('background', 'rgba(16, 18, 26, 0.28)', 'important');
    lyricsContainer.style.setProperty('background-color', 'rgba(16, 18, 26, 0.28)', 'important');
    lyricsContainer.style.setProperty('backdrop-filter', 'blur(28px) saturate(190%) contrast(105%)', 'important');
    lyricsContainer.style.setProperty('-webkit-backdrop-filter', 'blur(28px) saturate(190%) contrast(105%)', 'important');
    lyricsContainer.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.16)', 'important');
    lyricsContainer.style.setProperty('border-radius', '28px', 'important');
    lyricsContainer.style.setProperty('box-shadow', '0 25px 60px rgba(0, 0, 0, 0.55), inset 0 1px 1.5px rgba(255, 255, 255, 0.28)', 'important');
    lyricsContainer.style.setProperty('position', 'fixed', 'important');
    lyricsContainer.style.setProperty('top', '50%', 'important');
    lyricsContainer.style.setProperty('left', '50%', 'important');
    lyricsContainer.style.setProperty('transform', 'translate(-50%, -50%)', 'important');
    lyricsContainer.style.setProperty('margin', '0', 'important');
    lyricsContainer.style.setProperty('display', 'flex', 'important');
    lyricsContainer.style.setProperty('flex-direction', 'column', 'important');
    lyricsContainer.style.setProperty('justify-content', 'space-between', 'important');
    lyricsContainer.style.setProperty('overflow', 'hidden', 'important');
    lyricsContainer.style.setProperty('box-sizing', 'border-box', 'important');
    lyricsContainer.style.setProperty('padding', '0', 'important');
    lyricsContainer.style.setProperty('padding-bottom', '0', 'important');
    lyricsContainer.style.setProperty('z-index', '99998', 'important');

    // Walk up ancestors: give ALL layers z-index 99990 and keep root overlay softly dimmed (0.22 opacity)
    let cur = lyricsContainer.parentElement;
    let topModalLayer = lyricsContainer;
    while (cur && cur !== document.body) {
      topModalLayer = cur;
      cur.style.setProperty('z-index', '99990', 'important');
      if (cur.matches && cur.matches('[class*="vkit-saxXpp"], .AudioLyricsLayer, .vkuiModalRoot, .vkuiPopoutRoot, [class*="ModalRoot"]')) {
        cur.style.setProperty('display', 'flex', 'important');
        cur.style.setProperty('align-items', 'center', 'important');
        cur.style.setProperty('justify-content', 'center', 'important');
        cur.style.setProperty('background', 'rgba(0, 0, 0, 0.22)', 'important');
        cur.style.setProperty('backdrop-filter', 'blur(8px) saturate(130%)', 'important');
        cur.style.setProperty('-webkit-backdrop-filter', 'blur(8px) saturate(130%)', 'important');
      } else {
        cur.style.setProperty('background', 'transparent', 'important');
        cur.style.setProperty('background-color', 'transparent', 'important');
        cur.style.setProperty('backdrop-filter', 'none', 'important');
        cur.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
        cur.style.setProperty('box-shadow', 'none', 'important');
        cur.style.setProperty('border', 'none', 'important');
      }
      cur = cur.parentElement;
    }

    // Ensure aura is strictly positioned in the DOM before topModalLayer
    const aura = document.getElementById('vk-lyrics-modal-aura');
    if (aura && topModalLayer && topModalLayer.parentElement === document.body) {
      if (aura.nextSibling !== topModalLayer) {
        document.body.insertBefore(aura, topModalLayer);
      }
    }

    // Strip solid background from intermediate container wrappers (strictly preserving close button & player elements)
    const wrappers = [
      ...Array.from(lyricsContainer.children || []),
      ...lyricsContainer.querySelectorAll('[class*="styles__content"], [class*="dM1sje"], [class*="MusicLyricsLayout"], ul, li')
    ];
    for (const w of wrappers) {
      if (
        w.id === 'vk-lyrics-close-btn' ||
        w.getAttribute('data-testid') === 'lyrics_modal_close_button' ||
        w.id === 'vk-lyrics-top-bar' ||
        w.classList.contains('vk-lyrics-top-bar') ||
        w.id === 'vk-genius-panel' ||
        w.closest('#vk-lyrics-top-bar') ||
        w.closest('#vk-genius-panel') ||
        w.id === 'vk-lyrics-progress-wrap' ||
        w.classList.contains('vk-lyrics-progress-wrap') ||
        w.classList.contains('vk-lyrics-progress-rail') ||
        w.classList.contains('vk-lyrics-progress-fill') ||
        w.classList.contains('MusicLyricsPlayer') ||
        w.classList.contains('MusicLyricsPlayer__timeWrapper') ||
        w.classList.contains('YSXSSx') ||
        w.querySelector('svg.vkuiIcon--cancel_20, svg[class*="cancel"]') ||
        w.matches('[class*="cancel"], [class*="YSXSSx"], [data-testid*="close"]')
      ) {
        continue;
      }
      w.style.setProperty('background', 'transparent', 'important');
      w.style.setProperty('background-color', 'transparent', 'important');
      w.style.setProperty('box-shadow', 'none', 'important');
      w.style.setProperty('border', 'none', 'important');
    }

    // 1. Header, Cover Art, Artist Pills
    const headerEl = lyricsContainer.querySelector(
      '[data-testid="audio-lyrics-header"], [data-testid*="header"], header, [class*="header" i], .audio_lyrics_header, .audio_lyrics_title_wrap'
    );
    if (headerEl) {
      headerEl.style.setProperty('background', 'transparent', 'important');
      headerEl.style.setProperty('border', 'none', 'important');
      headerEl.style.setProperty('padding', '20px 64px 12px 22px', 'important');
      headerEl.style.setProperty('display', 'flex', 'important');
      headerEl.style.setProperty('align-items', 'center', 'important');
      headerEl.style.setProperty('justify-content', 'flex-start', 'important');
      headerEl.style.setProperty('gap', '14px', 'important');
      headerEl.style.setProperty('width', '100%', 'important');
      headerEl.style.setProperty('box-sizing', 'border-box', 'important');
      headerEl.style.setProperty('flex-shrink', '0', 'important');
    }

    // Cover art
    const coverImg = lyricsContainer.querySelector('img');
    if (coverImg) {
      coverImg.style.setProperty('width', '52px', 'important');
      coverImg.style.setProperty('height', '52px', 'important');
      coverImg.style.setProperty('min-width', '52px', 'important');
      coverImg.style.setProperty('min-height', '52px', 'important');
      coverImg.style.setProperty('border-radius', '12px', 'important');
      coverImg.style.setProperty('object-fit', 'cover', 'important');
      coverImg.style.setProperty('box-shadow', '0 4px 14px rgba(0, 0, 0, 0.35)', 'important');
      coverImg.style.setProperty('margin', '0', 'important');
    }

    // Artist tags as pill chips
    const artistLinks = lyricsContainer.querySelectorAll('header a, [class*="header" i] a, [class*="artist" i] a, [class*="author" i] a, a[class*="vkit-b0dQw7"]');
    for (const a of artistLinks) {
      a.style.setProperty('background', 'rgba(255, 255, 255, 0.12)', 'important');
      a.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.08)', 'important');
      a.style.setProperty('border-radius', '10px', 'important');
      a.style.setProperty('padding', '2px 8px', 'important');
      a.style.setProperty('font-size', '11.5px', 'important');
      a.style.setProperty('font-weight', '500', 'important');
      a.style.setProperty('color', 'rgba(255, 255, 255, 0.78)', 'important');
      a.style.setProperty('margin-right', '5px', 'important');
      a.style.setProperty('margin-top', '4px', 'important');
      a.style.setProperty('display', 'inline-flex', 'important');
      a.style.setProperty('text-decoration', 'none', 'important');
    }

    // Helpers for finding lyrics components
    function findLyricsTimeEl(container) {
      if (!container) return null;
      // 1. Check known VK time wrapper class
      const timeWrap = container.querySelector('[class*="MusicLyricsPlayer__timeWrapper"], [class*="timeWrapper"]');
      if (timeWrap) {
        const matches = timeWrap.querySelectorAll('span, div, time, p');
        for (const m of matches) {
          const txt = (m.textContent || '').trim();
          if (/^\d+:\d{2}(:\d{2})?$/.test(txt)) return m;
        }
        if (/^\d+:\d{2}(:\d{2})?$/.test((timeWrap.textContent || '').trim())) return timeWrap;
      }
      // 2. Search bottom player or list items first
      const bottomArea = container.querySelector('li:last-child, [class*="Player"], footer') || container;
      const elements = bottomArea.querySelectorAll('time, span, div, p, b');
      for (const el of elements) {
        if (el.children.length === 0) {
          const txt = (el.textContent || '').trim();
          if (/^\d+:\d{2}(:\d{2})?$/.test(txt)) return el;
        }
      }
      // 3. Fallback anywhere in container
      for (const el of container.querySelectorAll('time, span, div, p, b')) {
        if (el.children.length === 0) {
          const txt = (el.textContent || '').trim();
          if (/^\d+:\d{2}(:\d{2})?$/.test(txt)) return el;
        }
      }
      return null;
    }

    function findLyricsPlayBtn(container) {
      if (!container) return null;
      let btn = container.querySelector(
        '[class*="PlayButton"], button[data-action="play"], button[data-action="pause"], [class*="state-button"], [class*="play" i], [class*="pause" i]'
      );
      if (btn) return btn;
      const allBtns = container.querySelectorAll('button, [role="button"]');
      for (const b of allBtns) {
        const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
        if (aria.includes('воспроиз') || aria.includes('пауз') || aria.includes('play') || aria.includes('pause')) {
          return b;
        }
      }
      return null;
    }

    function findLyricsDockEl(container, timeSpan, playBtn) {
      if (timeSpan && playBtn) {
        let p = timeSpan.parentElement;
        while (p && p !== container) {
          if (p.contains(playBtn)) return p;
          p = p.parentElement;
        }
      }
      if (timeSpan) {
        return timeSpan.closest('li > div') || timeSpan.closest('li') || timeSpan.parentElement;
      }
      return null;
    }

    function findLyricsCloseBtn(container) {
      if (!container) return null;
      let btn = container.querySelector(
        '#vk-lyrics-close-btn, [class*="YSXSSx"], [class*="cancel"], [aria-label*="акрыть" i], [title*="акрыть" i], button[class*="close" i], [class*="Close" i], svg.vkuiIcon--cancel_20'
      );
      if (btn) {
        if (btn.tagName === 'svg' || btn.tagName === 'SVG') {
          btn = btn.closest('[role="button"], button, .vkuiInternalTappable, div') || btn;
        }
        return btn;
      }
      try {
        const cRect = container.getBoundingClientRect();
        const svgs = container.querySelectorAll('svg');
        for (const svg of svgs) {
          const r = svg.getBoundingClientRect();
          if (r.top < cRect.top + 100 && r.right > cRect.right - 100) {
            return svg.closest('[role="button"], button, .vkuiInternalTappable, div') || svg;
          }
        }
      } catch (e) { }
      return null;
    }

    // 1. Close Button (iOS Glassmorphism Disc)
    let closeBtn = lyricsContainer.querySelector('#vk-lyrics-close-btn');
    if (!closeBtn) {
      const cancelSvg = lyricsContainer.querySelector('svg.vkuiIcon--cancel_20, svg[class*="cancel" i]');
      if (cancelSvg) {
        closeBtn = cancelSvg.closest('[class*="YSXSSx"]') ||
          cancelSvg.closest('button, [role="button"], .vkuiInternalTappable') ||
          cancelSvg.parentElement;
      }
    }
    if (!closeBtn) {
      closeBtn = lyricsContainer.querySelector('[class*="YSXSSx"], [data-testid="lyrics_modal_close_button"]');
    }

    if (closeBtn) {
      closeBtn.id = 'vk-lyrics-close-btn';

      // Ensure parent wrappers are transparent and don't draw extra circles/borders
      let p = closeBtn.parentElement;
      while (p && p !== lyricsContainer) {
        p.style.setProperty('background', 'transparent', 'important');
        p.style.setProperty('background-color', 'transparent', 'important');
        p.style.setProperty('border', 'none', 'important');
        p.style.setProperty('box-shadow', 'none', 'important');
        p = p.parentElement;
      }

      closeBtn.style.setProperty('position', 'absolute', 'important');
      closeBtn.style.setProperty('top', '18px', 'important');
      closeBtn.style.setProperty('right', '18px', 'important');
      closeBtn.style.setProperty('width', '36px', 'important');
      closeBtn.style.setProperty('height', '36px', 'important');
      closeBtn.style.setProperty('min-width', '36px', 'important');
      closeBtn.style.setProperty('min-height', '36px', 'important');
      closeBtn.style.setProperty('border-radius', '50%', 'important');
      closeBtn.style.setProperty('background', 'linear-gradient(135deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.08) 100%)', 'important');
      closeBtn.style.setProperty('background-color', 'rgba(255, 255, 255, 0.16)', 'important');
      closeBtn.style.setProperty('backdrop-filter', 'blur(25px) saturate(190%) contrast(110%)', 'important');
      closeBtn.style.setProperty('-webkit-backdrop-filter', 'blur(25px) saturate(190%) contrast(110%)', 'important');
      closeBtn.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.32)', 'important');
      closeBtn.style.setProperty('box-shadow', 'inset 0 1px 1.5px rgba(255, 255, 255, 0.55), inset 0 -1px 1px rgba(0, 0, 0, 0.2), 0 8px 20px rgba(0, 0, 0, 0.35)', 'important');
      closeBtn.style.setProperty('display', 'flex', 'important');
      closeBtn.style.setProperty('align-items', 'center', 'important');
      closeBtn.style.setProperty('justify-content', 'center', 'important');
      closeBtn.style.setProperty('color', '#FFFFFF', 'important');
      closeBtn.style.setProperty('fill', '#FFFFFF', 'important');
      closeBtn.style.setProperty('cursor', 'pointer', 'important');
      closeBtn.style.setProperty('pointer-events', 'auto', 'important');
      closeBtn.style.setProperty('padding', '0', 'important');
      closeBtn.style.setProperty('margin', '0', 'important');
      closeBtn.style.setProperty('z-index', '100010', 'important');
      closeBtn.style.setProperty('visibility', 'visible', 'important');
      closeBtn.style.setProperty('opacity', '1', 'important');

      // Hide screen-reader text so it doesn't shift the icon
      const srSpans = closeBtn.querySelectorAll('span');
      for (const sp of srSpans) {
        sp.style.setProperty('display', 'none', 'important');
      }

      const closeSvg = closeBtn.querySelector('svg');
      if (closeSvg) {
        closeSvg.style.setProperty('color', '#FFFFFF', 'important');
        closeSvg.style.setProperty('fill', '#FFFFFF', 'important');
        closeSvg.style.setProperty('stroke', '#FFFFFF', 'important');
        closeSvg.style.setProperty('width', '16px', 'important');
        closeSvg.style.setProperty('height', '16px', 'important');
        closeSvg.style.setProperty('opacity', '1', 'important');
        closeSvg.style.setProperty('display', 'block', 'important');
        for (const pt of closeSvg.querySelectorAll('path, use, g, polygon, circle')) {
          pt.style.setProperty('fill', '#FFFFFF', 'important');
          pt.style.setProperty('color', '#FFFFFF', 'important');
          pt.style.setProperty('stroke', '#FFFFFF', 'important');
          pt.style.setProperty('opacity', '1', 'important');
        }
      } else if (!closeBtn.querySelector('.vk-lyrics-custom-cross')) {
        closeBtn.innerHTML = '<svg class="vk-lyrics-custom-cross" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block!important;width:14px!important;height:14px!important;pointer-events:none!important;"><path d="M11 3L3 11M3 3L11 11" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      }

      // Hide or neutralize any other candidate dismiss elements in lyricsContainer so there are never two circles
      const otherDismiss = lyricsContainer.querySelectorAll(
        '[class*="YSXSSx"], .vkuiModalCardBase__dismiss, [class*="ModalCardBase__dismiss"], .vkuiModalDismissButton, [class*="ModalDismissButton"], [class*="dismiss" i], .vk-custom-close-cross'
      );
      for (const od of otherDismiss) {
        if (od !== closeBtn && !closeBtn.contains(od)) {
          if (od.contains(closeBtn)) {
            od.style.setProperty('background', 'transparent', 'important');
            od.style.setProperty('background-color', 'transparent', 'important');
            od.style.setProperty('border', 'none', 'important');
            od.style.setProperty('box-shadow', 'none', 'important');
          } else {
            od.style.setProperty('display', 'none', 'important');
          }
        }
      }

      if (!closeBtn.__hasLyricsDismissHandler) {
        closeBtn.__hasLyricsDismissHandler = true;
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          dismissLyricsModal();
        });
      }
    }

    // 2. Lyrics Content Area
    if (!contentEl) {
      contentEl = lyricsContainer.querySelector(
        '[class*="styles__content"], [class*="MusicLyricsLayout__content"], [class*="Content"], [class*="content"]'
      );
    }
    if (contentEl) {
      contentEl.style.setProperty('background', 'transparent', 'important');
      contentEl.style.setProperty('flex', '1 1 auto', 'important');
      contentEl.style.setProperty('overflow-y', 'auto', 'important');
      contentEl.style.setProperty('overflow-x', 'hidden', 'important');
      contentEl.style.setProperty('padding', '8px 24px 84px 24px', 'important');
      contentEl.style.setProperty('margin', '0', 'important');
      contentEl.style.setProperty('margin-bottom', '0', 'important');
      contentEl.style.setProperty('box-sizing', 'border-box', 'important');
      contentEl.style.setProperty('width', '100%', 'important');
      contentEl.style.setProperty('min-height', '0', 'important');
    }

    // Mount or update Genius Lyrics immediately (do NOT wait for playerBlock!)
    try { mountOrUpdateGeniusLyrics(lyricsContainer, contentEl); } catch (e) { }

    // 3. Bottom Player Dock (iOS Glassmorphism Floating Pill)
    const playerBlock = lyricsContainer.querySelector('[data-testid="audio_lyrics_player"]') ||
      lyricsContainer.querySelector('[class*="audio_lyrics_player"], li:last-child');

    if (playerBlock) {
      playerBlock.style.setProperty('background', 'transparent', 'important');
      playerBlock.style.setProperty('position', 'absolute', 'important');
      playerBlock.style.setProperty('bottom', '0', 'important');
      playerBlock.style.setProperty('left', '0', 'important');
      playerBlock.style.setProperty('right', '0', 'important');
      playerBlock.style.setProperty('padding', '0 16px 16px 16px', 'important');
      playerBlock.style.setProperty('padding-top', '0', 'important');
      playerBlock.style.setProperty('padding-bottom', '16px', 'important');
      playerBlock.style.setProperty('padding-left', '16px', 'important');
      playerBlock.style.setProperty('padding-right', '16px', 'important');
      playerBlock.style.setProperty('margin', '0', 'important');
      playerBlock.style.setProperty('width', '100%', 'important');
      playerBlock.style.setProperty('box-sizing', 'border-box', 'important');
      playerBlock.style.setProperty('flex-shrink', '0', 'important');
      playerBlock.style.setProperty('z-index', '10', 'important');
      playerBlock.style.setProperty('pointer-events', 'auto', 'important');

      const innerLi = playerBlock.querySelector('li') || (playerBlock.tagName === 'LI' ? playerBlock : null);
      if (innerLi) {
        innerLi.style.setProperty('background', 'transparent', 'important');
        innerLi.style.setProperty('padding', '0', 'important');
        innerLi.style.setProperty('margin', '0', 'important');
        innerLi.style.setProperty('border', 'none', 'important');
        innerLi.style.setProperty('box-shadow', 'none', 'important');
        innerLi.style.setProperty('list-style', 'none', 'important');
        innerLi.style.setProperty('width', '100%', 'important');
      }

      const innerDiv = playerBlock.querySelector('li > div');
      if (innerDiv) {
        innerDiv.style.setProperty('background', 'transparent', 'important');
        innerDiv.style.setProperty('padding', '0', 'important');
        innerDiv.style.setProperty('padding-top', '0', 'important');
        innerDiv.style.setProperty('padding-bottom', '0', 'important');
        innerDiv.style.setProperty('margin', '0', 'important');
        innerDiv.style.setProperty('width', '100%', 'important');
        innerDiv.style.padding = '0';
        innerDiv.style.paddingTop = '0';
        innerDiv.style.paddingBottom = '0';
      }

      // The dock row (holds progress bar, time, and controls)
      const dockRow = playerBlock.querySelector('.C8aBd2') || playerBlock.querySelector('[class*="TuEdKy"]') || playerBlock;
      dockRow.id = 'vk-lyrics-dock';
      dockRow.style.setProperty('background', 'rgba(255, 255, 255, 0.08)', 'important');
      dockRow.style.setProperty('background-color', 'rgba(255, 255, 255, 0.08)', 'important');
      dockRow.style.setProperty('backdrop-filter', 'blur(20px)', 'important');
      dockRow.style.setProperty('-webkit-backdrop-filter', 'blur(20px)', 'important');
      dockRow.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.12)', 'important');
      dockRow.style.setProperty('border-radius', '22px', 'important');
      dockRow.style.setProperty('box-shadow', 'inset 0 1px 1px rgba(255, 255, 255, 0.16), 0 6px 18px rgba(0, 0, 0, 0.25)', 'important');
      dockRow.style.setProperty('width', '100%', 'important');
      dockRow.style.setProperty('height', '60px', 'important');
      dockRow.style.setProperty('min-height', '60px', 'important');
      dockRow.style.setProperty('max-height', '60px', 'important');
      dockRow.style.setProperty('margin', '0', 'important');
      dockRow.style.setProperty('padding', '0 16px', 'important');
      dockRow.style.setProperty('box-sizing', 'border-box', 'important');
      dockRow.style.setProperty('display', 'flex', 'important');
      dockRow.style.setProperty('flex-direction', 'row', 'important');
      dockRow.style.setProperty('align-items', 'center', 'important');
      dockRow.style.setProperty('justify-content', 'space-between', 'important');
      dockRow.style.setProperty('gap', '12px', 'important');

      // 3A. Progress Bar
      let progressBar = dockRow.querySelector('[data-testid="audio_lyrics_progress_bar"]');
      if (progressBar) {
        progressBar.style.setProperty('flex', '1 1 auto', 'important');
        progressBar.style.setProperty('width', 'auto', 'important');
        progressBar.style.setProperty('min-width', '130px', 'important');
        progressBar.style.setProperty('height', '28px', 'important');
        progressBar.style.setProperty('display', 'flex', 'important');
        progressBar.style.setProperty('align-items', 'center', 'important');
        progressBar.style.setProperty('position', 'relative', 'important');
        progressBar.style.setProperty('cursor', 'pointer', 'important');
        progressBar.style.setProperty('margin', '0', 'important');
        progressBar.style.setProperty('padding', '0', 'important');

        // Style VK's internal slider track and fill
        const vkitContainers = progressBar.querySelectorAll('[class*="vkit-VPuXG4"]');
        for (const vc of vkitContainers) {
          vc.style.setProperty('position', 'absolute', 'important');
          vc.style.setProperty('left', '0', 'important');
          vc.style.setProperty('right', '0', 'important');
          vc.style.setProperty('top', '50%', 'important');
          vc.style.setProperty('transform', 'translateY(-50%)', 'important');
          vc.style.setProperty('width', '100%', 'important');
          vc.style.setProperty('height', '4px', 'important');
          vc.style.setProperty('border-radius', '2px', 'important');
          vc.style.setProperty('overflow', 'hidden', 'important');
        }

        // Ensure role="slider" has full height inside the 4px track wrapper
        const sliders = progressBar.querySelectorAll('[role="slider"], [class*="vkit-yeJH45"]');
        for (const sl of sliders) {
          sl.style.setProperty('position', 'absolute', 'important');
          sl.style.setProperty('left', '0', 'important');
          sl.style.setProperty('top', '0', 'important');
          sl.style.setProperty('width', '100%', 'important');
          sl.style.setProperty('height', '100%', 'important');
          sl.style.setProperty('display', 'block', 'important');
        }

        // Rail (background groove)
        const bgTracks = progressBar.querySelectorAll('[class*="1mNpRo"], [class*="S6LppA"]');
        for (const bg of bgTracks) {
          bg.style.setProperty('background', 'rgba(255, 255, 255, 0.22)', 'important');
          bg.style.setProperty('background-color', 'rgba(255, 255, 255, 0.22)', 'important');
          bg.style.setProperty('height', '100%', 'important');
          bg.style.setProperty('width', '100%', 'important');
          bg.style.setProperty('border-radius', '2px', 'important');
        }

        // Fill line
        const nativeFill = progressBar.querySelector('[class*="ss1XxS"]');
        if (nativeFill) {
          nativeFill.id = 'vk-lyrics-progress-fill';
          nativeFill.style.setProperty('background', '#FFFFFF', 'important');
          nativeFill.style.setProperty('background-color', '#FFFFFF', 'important');
          nativeFill.style.setProperty('height', '100%', 'important');
          nativeFill.style.setProperty('border-radius', '2px', 'important');
          nativeFill.style.setProperty('box-shadow', '0 0 6px rgba(255, 255, 255, 0.5)', 'important');
          nativeFill.style.setProperty('z-index', '2', 'important');
        }

        // Remove old dummy custom rail if present
        const oldCustomRail = progressBar.querySelector('#vk-lyrics-progress-custom-rail');
        if (oldCustomRail) oldCustomRail.remove();

        // Click-to-seek handler on progressBar
        if (!progressBar.__hasSeekHandler) {
          progressBar.__hasSeekHandler = true;
          progressBar.addEventListener('click', (e) => {
            const rect = progressBar.getBoundingClientRect();
            if (rect.width <= 0) return;
            const clickX = e.clientX - rect.left;
            const frac = Math.max(0, Math.min(1, clickX / rect.width));
            const dur = (Number.isFinite(currentTrack.duration) && currentTrack.duration > 0) ? currentTrack.duration : 0;
            const targetTime = frac * dur;

            currentTrack.currentTime = targetTime;
            updateLyricsProgressBar(targetTime, dur);
            sendCommandToPage('seek', { time: targetTime, progress: frac });
            sendTrackUpdate(true);
            try { vkGeniusOnTimeUpdate(targetTime, dur); } catch (err) {}
          });
        }
      }

      // 3B. Time Badge Capsule
      const timeContainer = dockRow.querySelector('[data-testid="audio_lyrics_progress_time"]') ||
        dockRow.querySelector('[class*="MusicLyricsPlayer__timeWrapper"]');
      if (timeContainer) {
        timeContainer.style.setProperty('flex', '0 0 auto', 'important');
        timeContainer.style.setProperty('width', 'auto', 'important');
        timeContainer.style.setProperty('margin', '0', 'important');
        timeContainer.style.setProperty('padding', '0', 'important');
        timeContainer.style.setProperty('display', 'flex', 'important');
        timeContainer.style.setProperty('align-items', 'center', 'important');

        const timeH4 = timeContainer.querySelector('h4') || timeContainer;
        timeH4.id = 'vk-lyrics-time-pill';
        timeH4.style.setProperty('background', 'rgba(255, 255, 255, 0.09)', 'important');
        timeH4.style.setProperty('background-color', 'rgba(255, 255, 255, 0.09)', 'important');
        timeH4.style.setProperty('border', '1.5px solid rgba(255, 255, 255, 0.18)', 'important');
        timeH4.style.setProperty('box-shadow', 'inset 0 1px 1px rgba(255, 255, 255, 0.2)', 'important');
        timeH4.style.setProperty('border-radius', '14px', 'important');
        timeH4.style.setProperty('padding', '3px 10px', 'important');
        timeH4.style.setProperty('font-size', '12px', 'important');
        timeH4.style.setProperty('font-weight', '600', 'important');
        timeH4.style.setProperty('color', 'rgba(255, 255, 255, 0.88)', 'important');
        timeH4.style.setProperty('letter-spacing', '0.3px', 'important');
        timeH4.style.setProperty('line-height', '1', 'important');
        timeH4.style.setProperty('display', 'inline-flex', 'important');
        timeH4.style.setProperty('align-items', 'center', 'important');
        timeH4.style.setProperty('justify-content', 'center', 'important');
        timeH4.style.setProperty('margin', '0', 'important');
      }

      // Hide spacer
      const spacer = dockRow.querySelector('[class*="vkit-S4nqJ8"]');
      if (spacer) {
        spacer.style.setProperty('display', 'none', 'important');
      }

      // 3C. Playback Controls Container [⏮ ▶ ⏭]
      const controlsBox = dockRow.querySelector('[data-testid="audioplayerplaybackcontrols"]') ||
        dockRow.querySelector('[class*="RN15tJ"]');
      if (controlsBox) {
        controlsBox.style.setProperty('flex', '0 0 auto', 'important');
        controlsBox.style.setProperty('display', 'flex', 'important');
        controlsBox.style.setProperty('flex-direction', 'row', 'important');
        controlsBox.style.setProperty('align-items', 'center', 'important');
        controlsBox.style.setProperty('justify-content', 'flex-end', 'important');
        controlsBox.style.setProperty('gap', '8px', 'important');
        controlsBox.style.setProperty('margin', '0', 'important');
        controlsBox.style.setProperty('padding', '0', 'important');
        controlsBox.style.setProperty('width', 'auto', 'important');
        controlsBox.style.setProperty('min-width', '110px', 'important');

        // All buttons in controlsBox
        const allBtns = controlsBox.querySelectorAll('button');
        for (const b of allBtns) {
          b.style.setProperty('position', 'static', 'important');
          b.style.setProperty('top', 'auto', 'important');
          b.style.setProperty('right', 'auto', 'important');
          b.style.setProperty('bottom', 'auto', 'important');
          b.style.setProperty('left', 'auto', 'important');
          b.style.setProperty('border', 'none', 'important');
          b.style.setProperty('cursor', 'pointer', 'important');
          b.style.setProperty('display', 'flex', 'important');
          b.style.setProperty('align-items', 'center', 'important');
          b.style.setProperty('justify-content', 'center', 'important');
          b.style.setProperty('padding', '0', 'important');
          b.style.setProperty('margin', '0', 'important');
          b.style.setProperty('visibility', 'visible', 'important');
          b.style.setProperty('opacity', '1', 'important');
          b.style.setProperty('transition', 'transform 0.15s ease', 'important');
        }

        // Backward button (⏮)
        const backwardBtn = controlsBox.querySelector('[data-testid="audio-player-controls-backward-button"]');
        if (backwardBtn) {
          backwardBtn.style.setProperty('position', 'static', 'important');
          backwardBtn.style.setProperty('display', 'flex', 'important');
          backwardBtn.style.setProperty('flex', '0 0 28px', 'important');
          backwardBtn.style.setProperty('width', '28px', 'important');
          backwardBtn.style.setProperty('height', '28px', 'important');
          backwardBtn.style.setProperty('min-width', '28px', 'important');
          backwardBtn.style.setProperty('min-height', '28px', 'important');
          backwardBtn.style.setProperty('background', 'transparent', 'important');
          backwardBtn.style.setProperty('background-color', 'transparent', 'important');
          backwardBtn.style.setProperty('box-shadow', 'none', 'important');
          backwardBtn.style.setProperty('border', 'none', 'important');
          backwardBtn.style.setProperty('border-radius', '0', 'important');
          backwardBtn.style.setProperty('color', '#FFFFFF', 'important');
          backwardBtn.style.setProperty('fill', '#FFFFFF', 'important');
          backwardBtn.style.setProperty('opacity', '0.9', 'important');
          const svg = backwardBtn.querySelector('svg');
          if (svg) {
            svg.style.setProperty('fill', '#FFFFFF', 'important');
            svg.style.setProperty('color', '#FFFFFF', 'important');
            svg.style.setProperty('width', '22px', 'important');
            svg.style.setProperty('height', '22px', 'important');
          }
        }

        // Padding inline wrapper for middle button
        const padInline = controlsBox.querySelector('.vkui-padding-inline');
        if (padInline) {
          padInline.style.setProperty('display', 'flex', 'important');
          padInline.style.setProperty('align-items', 'center', 'important');
          padInline.style.setProperty('justify-content', 'center', 'important');
          padInline.style.setProperty('padding', '0', 'important');
          padInline.style.setProperty('margin', '0', 'important');
          padInline.style.setProperty('flex', '0 0 36px', 'important');
          padInline.style.setProperty('width', '36px', 'important');
          padInline.style.setProperty('height', '36px', 'important');
        }

        // State button (▶ / ⏸) — Solid White Circle (~36px) matching Apple Music
        const stateBtn = controlsBox.querySelector('[data-testid="audio-player-controls-state-button"]');
        if (stateBtn) {
          stateBtn.style.setProperty('position', 'static', 'important');
          stateBtn.style.setProperty('display', 'flex', 'important');
          stateBtn.style.setProperty('align-items', 'center', 'important');
          stateBtn.style.setProperty('justify-content', 'center', 'important');
          stateBtn.style.setProperty('flex', '0 0 36px', 'important');
          stateBtn.style.setProperty('width', '36px', 'important');
          stateBtn.style.setProperty('height', '36px', 'important');
          stateBtn.style.setProperty('min-width', '36px', 'important');
          stateBtn.style.setProperty('min-height', '36px', 'important');
          stateBtn.style.setProperty('max-width', '36px', 'important');
          stateBtn.style.setProperty('max-height', '36px', 'important');
          stateBtn.style.setProperty('border-radius', '50%', 'important');
          stateBtn.style.setProperty('border', 'none', 'important');
          stateBtn.style.setProperty('box-shadow', '0 4px 14px rgba(0, 0, 0, 0.45)', 'important');
          stateBtn.style.setProperty('opacity', '1', 'important');
          stateBtn.style.setProperty('padding', '0', 'important');
          stateBtn.style.setProperty('margin', '0', 'important');

          const svg = stateBtn.querySelector('svg');
          if (svg) {
            const svgClass = (svg.getAttribute('class') || (svg.className && svg.className.baseVal) || '');
            const isCircleIcon = svgClass.includes('circle');

            if (isCircleIcon) {
              // Circle cutout icon: button dark background (#111319), SVG white (#FFFFFF)
              // -> The 36px SVG renders a solid pure white circle, and the dark button background shows through the hollow triangle/pause bars
              stateBtn.style.setProperty('background', '#111319', 'important');
              stateBtn.style.setProperty('background-color', '#111319', 'important');
              svg.style.setProperty('fill', '#FFFFFF', 'important');
              svg.style.setProperty('color', '#FFFFFF', 'important');
              svg.style.setProperty('width', '36px', 'important');
              svg.style.setProperty('height', '36px', 'important');
              svg.style.setProperty('min-width', '36px', 'important');
              svg.style.setProperty('min-height', '36px', 'important');
              svg.style.setProperty('opacity', '1', 'important');

              const path = svg.querySelector('path');
              if (path) {
                path.style.setProperty('fill', '#FFFFFF', 'important');
                path.style.setProperty('color', '#FFFFFF', 'important');
                path.style.setProperty('opacity', '1', 'important');
              }
            } else {
              // Bare icon: button white circle (#FFFFFF), SVG black (#111319)
              stateBtn.style.setProperty('background', '#FFFFFF', 'important');
              stateBtn.style.setProperty('background-color', '#FFFFFF', 'important');
              svg.style.setProperty('fill', '#111319', 'important');
              svg.style.setProperty('color', '#111319', 'important');
              svg.style.setProperty('width', '20px', 'important');
              svg.style.setProperty('height', '20px', 'important');
              svg.style.setProperty('opacity', '1', 'important');

              const path = svg.querySelector('path');
              if (path) {
                path.style.setProperty('fill', '#111319', 'important');
                path.style.setProperty('color', '#111319', 'important');
                path.style.setProperty('opacity', '1', 'important');
              }
            }
          } else {
            stateBtn.style.setProperty('background', '#FFFFFF', 'important');
            stateBtn.style.setProperty('background-color', '#FFFFFF', 'important');
          }
        }

        // Forward button (⏭)
        const forwardBtn = controlsBox.querySelector('[data-testid="audio-player-controls-forward-button"]');
        if (forwardBtn) {
          forwardBtn.style.setProperty('position', 'static', 'important');
          forwardBtn.style.setProperty('display', 'flex', 'important');
          forwardBtn.style.setProperty('flex', '0 0 28px', 'important');
          forwardBtn.style.setProperty('width', '28px', 'important');
          forwardBtn.style.setProperty('height', '28px', 'important');
          forwardBtn.style.setProperty('min-width', '28px', 'important');
          forwardBtn.style.setProperty('min-height', '28px', 'important');
          forwardBtn.style.setProperty('background', 'transparent', 'important');
          forwardBtn.style.setProperty('background-color', 'transparent', 'important');
          forwardBtn.style.setProperty('box-shadow', 'none', 'important');
          forwardBtn.style.setProperty('border', 'none', 'important');
          forwardBtn.style.setProperty('border-radius', '0', 'important');
          forwardBtn.style.setProperty('color', '#FFFFFF', 'important');
          forwardBtn.style.setProperty('fill', '#FFFFFF', 'important');
          forwardBtn.style.setProperty('opacity', '0.9', 'important');
          const svg = forwardBtn.querySelector('svg');
          if (svg) {
            svg.style.setProperty('fill', '#FFFFFF', 'important');
            svg.style.setProperty('color', '#FFFFFF', 'important');
            svg.style.setProperty('width', '22px', 'important');
            svg.style.setProperty('height', '22px', 'important');
          }
        }
      }

      // Update progress fill
      updateLyricsProgressBar(currentTrack.currentTime, currentTrack.duration);

      // Mount or update Genius Lyrics & Karaoke
      try { mountOrUpdateGeniusLyrics(lyricsContainer, contentEl); } catch (e) { }
    }
  } catch (e) {
    console.error('[unifyLyricsModal Error]:', e);
    try { ipcRenderer.send('app:log', 'ERROR', '[unifyLyricsModal Error]: ' + (e ? e.stack || e.message : e)); } catch (err) { }
  }
}

function injectPageBridge() {
  const existing = document.getElementById('vk-desktop-page-bridge');
  if (existing) return;

  const script = document.createElement('script');
  script.id = 'vk-desktop-page-bridge';
  script.textContent = `
    (function() {
      window.__allAudios = [];
      window.__activeAudio = null;
      var initVol = 0.8;
      try {
        var stored = localStorage.getItem('ap_vol') || localStorage.getItem('audio_vol');
        if (stored) {
          var num = Number(stored);
          if (num > 1) initVol = Math.max(0, Math.min(1, num / 100));
          else if (num >= 0) initVol = num;
        }
      } catch (e) {}
      window.__currentVolume = initVol;

      // Disable Geolocation in page context
      try {
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition = function(s, e) {
            if (typeof e === 'function') e({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1 });
          };
          navigator.geolocation.watchPosition = function(s, e) {
            if (typeof e === 'function') e({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1 });
            return 0;
          };
          navigator.geolocation.clearWatch = function() {};
        }
      } catch(e) {}

      function registerAudioInstance(audio) {
        if (!audio) return;
        if (audio.tagName && audio.tagName.toUpperCase() !== 'AUDIO') return;
        if (!window.__allAudios.includes(audio)) {
          window.__allAudios.push(audio);
        }
        if (!window.__activeAudio || window.__activeAudio.paused || window.__activeAudio === audio) {
          window.__activeAudio = audio;
        }

        // Apply current target volume immediately
        if (typeof window.__currentVolume === 'number') {
          try {
            audio.volume = window.__currentVolume;
            audio.muted = (window.__currentVolume === 0);
          } catch(e) {}
        }

        // Put unattached audio elements into hidden DOM container so isolated preload sees them
        try {
          if (!audio.parentNode && document.documentElement) {
            let holder = document.getElementById('vk-desktop-audio-container');
            if (!holder) {
              holder = document.createElement('div');
              holder.id = 'vk-desktop-audio-container';
              holder.style.cssText = 'display:none!important;position:absolute!important;top:-9999px!important;';
              document.documentElement.appendChild(holder);
            }
            holder.appendChild(audio);
          }
        } catch(e) {}

        try {
          if (!audio.src && !audio.crossOrigin) {
            audio.crossOrigin = 'anonymous';
          }
        } catch (e) {}

        if (audio.__bridgeHooked) return;
        audio.__bridgeHooked = true;

        function emitTime() {
          if (!audio) return;
          const dur = Number(audio.duration);
          const cur = Number(audio.currentTime);
          if (cur >= 900 || (dur > 0 && cur > dur + 5)) return;
          if (Number.isFinite(dur) && dur > 2 && Number.isFinite(cur) && cur >= 0) {
            if (window.__activeAudio && window.__activeAudio !== audio && audio.paused) {
              return;
            }
            window.postMessage({
              source: 'vk-page-bridge',
              action: 'audio-time',
              currentTime: cur,
              duration: dur,
              volume: (typeof window.__currentVolume === 'number') ? window.__currentVolume : audio.volume,
              isPlaying: !audio.paused
            }, '*');
          }
        }

        audio.addEventListener('timeupdate', emitTime);
        audio.addEventListener('seeked', emitTime);
        audio.addEventListener('loadstart', function() {
          const curSrc = audio.src || audio.currentSrc || '';
          if (audio.__bridgeLastSrc && curSrc && audio.__bridgeLastSrc !== curSrc) {
            audio.__bridgeLastSrc = curSrc;
            try { audio.currentTime = 0; } catch(e) {}
          } else if (!audio.__bridgeLastSrc && curSrc) {
            audio.__bridgeLastSrc = curSrc;
          }
        });
        audio.addEventListener('loadedmetadata', function() {
          const curSrc = audio.src || audio.currentSrc || '';
          if (audio.__bridgeLastSrc && curSrc && audio.__bridgeLastSrc !== curSrc) {
            audio.__bridgeLastSrc = curSrc;
            try { audio.currentTime = 0; } catch(e) {}
          }
          if (typeof window.__currentVolume === 'number') {
            try {
              audio.volume = window.__currentVolume;
              audio.muted = (window.__currentVolume === 0);
            } catch(e) {}
          }
          emitTime();
        });
        audio.addEventListener('durationchange', emitTime);
        audio.addEventListener('play', function() {
          const curSrc = audio.src || audio.currentSrc || '';
          const isNewAudio = window.__activeAudio && window.__activeAudio !== audio;
          const isNewSrc = audio.__bridgeLastSrc && curSrc && audio.__bridgeLastSrc !== curSrc;
          window.__activeAudio = audio;
          if (isNewSrc || isNewAudio) {
            audio.__bridgeLastSrc = curSrc;
            if (audio.currentTime > 0.5) {
              try { audio.currentTime = 0; } catch(e) {}
            }
          } else if (!audio.__bridgeLastSrc && curSrc) {
            audio.__bridgeLastSrc = curSrc;
          }
          if (typeof window.__currentVolume === 'number') {
            try {
              audio.volume = window.__currentVolume;
              audio.muted = (window.__currentVolume === 0);
            } catch(e) {}
          }
          resumeAudio();
          if (hookedMedia !== audio) {
            setupAudioStream(audio);
          }
          emitTime();
        });
        audio.addEventListener('pause', emitTime);
        audio.addEventListener('volumechange', function() {
          if (typeof window.__currentVolume === 'number' && Math.abs(audio.volume - window.__currentVolume) > 0.04 && !audio.__settingVol) {
            try {
              audio.__settingVol = true;
              audio.volume = window.__currentVolume;
              audio.muted = (window.__currentVolume === 0);
              audio.__settingVol = false;
            } catch(e) {
              audio.__settingVol = false;
            }
          }
          // Do NOT call emitTime() here: volume adjustment must not trigger time progress updates
        });
      }

      var OrigAudioContext = window.AudioContext || window.webkitAudioContext;
      var audioCtx = null;
      var analyser = null;
      var dataArray = null;
      var hookedMedia = null;
      var smoothedBeat = 0;

      function resumeAudio() {
        if (audioCtx && audioCtx.state === 'suspended') {
          try { audioCtx.resume(); } catch(e) {}
        }
      }
      window.addEventListener('pointerdown', resumeAudio, { capture: true, passive: true });
      window.addEventListener('keydown', resumeAudio, { capture: true, passive: true });

      function setupAudioStream(media) {
        if (!media) return;
        try {
          if (!audioCtx && OrigAudioContext) {
            audioCtx = new OrigAudioContext();
          }
          resumeAudio();

          if (!analyser && audioCtx) {
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 2048; // 1024 frequency bins for precise sub-bass & kick analysis
            analyser.smoothingTimeConstant = 0.4;
            dataArray = new Uint8Array(analyser.frequencyBinCount);
          }

          if (media.__visualizerHooked) {
            hookedMedia = media;
            return;
          }

          var connected = false;
          // Priority 1: createMediaElementSource (pure audio pipeline)
          try {
            if (!media.__mediaElementSourceNode && audioCtx && analyser) {
              var source = audioCtx.createMediaElementSource(media);
              media.__mediaElementSourceNode = source;
              source.connect(analyser);
              analyser.connect(audioCtx.destination);
              media.__visualizerHooked = true;
              connected = true;
            }
          } catch (e1) {
            // Priority 2: captureStream fallback if crossOrigin or already connected
            try {
              var stream = media.captureStream ? media.captureStream() : (media.mozCaptureStream ? media.mozCaptureStream() : null);
              if (stream && !media.__mediaStreamSourceNode && audioCtx && analyser) {
                var streamSource = audioCtx.createMediaStreamSource(stream);
                media.__mediaStreamSourceNode = streamSource;
                streamSource.connect(analyser);
                media.__visualizerHooked = true;
                connected = true;
              }
            } catch (e2) {}
          }

          if (connected || media.__visualizerHooked) {
            hookedMedia = media;
          }
        } catch(e) {}
      }

      var lastPostTime = 0;
      function visualizerLoop() {
        requestAnimationFrame(visualizerLoop);

        var media = window.__activeAudio;
        if (media && !media.paused && (!hookedMedia || hookedMedia !== media)) {
          setupAudioStream(media);
        }

        var auraEl = document.getElementById('vk-app-background-aura');
        var lyricsAuraEl = document.getElementById('vk-lyrics-modal-aura');

        var isPlaying = (media && !media.paused && !media.ended);

        if (isPlaying && analyser && dataArray) {
          try {
            analyser.getByteFrequencyData(dataArray);

            // Bins 1 to 7 (~20Hz to ~160Hz): Punchy Bass & Kick drum
            var bassSum = 0;
            for (var b = 1; b <= 7; b++) {
              bassSum += dataArray[b];
            }
            var rawBass = bassSum / (7 * 255);

            // Bins 8 to 24 (~160Hz to ~520Hz): Music Body & Midrange
            var midSum = 0;
            for (var m = 8; m <= 24; m++) {
              midSum += dataArray[m];
            }
            var rawMid = midSum / (17 * 255);

            // Wallpaper Engine algorithm:
            // 1. Noise gate below 0.04 to keep silence perfectly still
            var cleanBass = Math.max(0, (rawBass - 0.04) / 0.96);
            // 2. Exponential power curve for punchy beat expansion
            var bassPunch = Math.pow(cleanBass, 1.35);
            var midBody = Math.pow(Math.max(0, (rawMid - 0.05) / 0.95), 1.5);

            var beatTarget = Math.min(1.0, bassPunch * 0.88 + midBody * 0.12);

            // 3. Spring / Asymmetric Attack & Decay envelope:
            // Fast attack (0.42) for instant kick thump
            // Smooth decay (0.10) for organic bounce
            if (beatTarget > smoothedBeat) {
              smoothedBeat += (beatTarget - smoothedBeat) * 0.42;
            } else {
              smoothedBeat += (beatTarget - smoothedBeat) * 0.10;
            }

            var now = performance.now();
            if (now - lastPostTime >= 40) {
              lastPostTime = now;
              window.postMessage({
                source: 'vk-page-bridge',
                action: 'audio-beat',
                bass: smoothedBeat,
                rawBass: rawBass,
                energy: (rawBass * 0.7 + rawMid * 0.3)
              }, '*');
            }
          } catch(e) {}
        } else {
          // When paused or stopped, decay smoothly to 0
          if (smoothedBeat > 0.001) {
            smoothedBeat *= 0.82;
          } else {
            smoothedBeat = 0;
          }
        }

        var beatVal = (smoothedBeat > 0.001) ? smoothedBeat.toFixed(3) : '0';

        if (auraEl) {
          auraEl.style.setProperty('--aura-beat-bass', beatVal);
        }
        if (lyricsAuraEl) {
          lyricsAuraEl.style.setProperty('--aura-beat-bass', beatVal);
        }
      }

      requestAnimationFrame(visualizerLoop);

      // Hook Audio constructor
      try {
        const OrigAudio = window.Audio;
        if (OrigAudio) {
          window.Audio = function() {
            const audio = new OrigAudio(...arguments);
            registerAudioInstance(audio);
            return audio;
          };
          window.Audio.prototype = OrigAudio.prototype;
        }
      } catch (e) {}

      // Hook document.createElement
      try {
        const origCreateElement = document.createElement.bind(document);
        document.createElement = function(tagName, options) {
          const el = origCreateElement(tagName, options);
          if (el && typeof tagName === 'string' && tagName.toLowerCase() === 'audio') {
            registerAudioInstance(el);
          }
          return el;
        };
      } catch (e) {}

      // Hook HTMLMediaElement play & pause
      try {
        const origPlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          if (this && this.tagName && this.tagName.toLowerCase() === 'audio') {
            registerAudioInstance(this);
          }
          if (typeof window.__currentVolume === 'number') {
            try {
              this.volume = window.__currentVolume;
              this.muted = (window.__currentVolume === 0);
            } catch (e) {}
          }
          return origPlay.apply(this, arguments);
        };
        const origPause = HTMLMediaElement.prototype.pause;
        HTMLMediaElement.prototype.pause = function() {
          if (this && this.tagName && this.tagName.toLowerCase() === 'audio') {
            registerAudioInstance(this);
          }
          return origPause.apply(this, arguments);
        };
      } catch (e) {}

      // Register any already existing audio elements
      try {
        document.querySelectorAll('audio').forEach(registerAudioInstance);
      } catch (e) {}

      // Hook Web Audio API AudioContext master gain
      try {
        const OrigAudioContext = window.AudioContext || window.webkitAudioContext;
        if (OrigAudioContext && !window.__audioCtxHooked) {
          window.__audioCtxHooked = true;
          window.__vkAudioContexts = [];
          window.AudioContext = window.webkitAudioContext = function() {
            const ctx = new OrigAudioContext(...arguments);
            window.__vkAudioContexts.push(ctx);
            try {
              const masterGain = ctx.createGain();
              masterGain.gain.value = (typeof window.__currentVolume === 'number') ? window.__currentVolume : 1.0;
              ctx.__masterGain = masterGain;
              masterGain.connect(ctx.destination);
              Object.defineProperty(ctx, 'destination', {
                get: function() { return masterGain; },
                configurable: true
              });
            } catch(e) {}
            return ctx;
          };
          window.AudioContext.prototype = OrigAudioContext.prototype;
        }
      } catch (e) {}

      window.__vk_ms_handlers = {};
      try {
        if (navigator.mediaSession && navigator.mediaSession.setActionHandler) {
          const origSetActionHandler = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
          navigator.mediaSession.setActionHandler = function(action, handler) {
            if (typeof handler === 'function') {
              window.__vk_ms_handlers[action] = handler;
            }
            return origSetActionHandler(action, handler);
          };
        }
      } catch (e) {}

      // Suppress audio ads
      try {
        if (window.AudioPlayer) {
          window.AudioPlayer.showAd = function() { return false; };
          window.AudioPlayer.playAd = function() { return false; };
          window.AudioPlayer.playPreroll = function() { return false; };
        }
      } catch (e) {}

      function getAp() {
        if (typeof window.getAudioPlayer === 'function') {
          return window.getAudioPlayer();
        }
        if (window.ap && (typeof window.ap.play === 'function' || typeof window.ap.togglePlay === 'function')) {
          return window.ap;
        }
        if (window.audioPlayer && typeof window.audioPlayer.play === 'function') {
          return window.audioPlayer;
        }
        return null;
      }

      function decodeHtml(html) {
        if (!html || typeof html !== 'string') return '';
        if (!html.includes('&')) return html;
        let text = html
          .replace(/&amp;/g, '&')
          .replace(/&#39;/g, "'")
          .replace(/&#039;/g, "'")
          .replace(/&apos;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&nbsp;/g, ' ')
          .replace(/&#x27;/g, "'")
          .replace(/&#x2F;/g, '/')
          .replace(/&#96;/g, '\x60')
          .replace(/&laquo;/g, '«')
          .replace(/&raquo;/g, '»')
          .replace(/&ndash;/g, '–')
          .replace(/&mdash;/g, '—');
        if (text.includes('&#') || text.includes('&')) {
          try {
            const txt = document.createElement('textarea');
            txt.innerHTML = text;
            text = txt.value;
          } catch(e) {}
        }
        return text;
      }

      function extractTrackData(cur) {
        if (!cur) return null;
        let title = '';
        let artist = '';
        let cover = '';
        let duration = 0;
        let fullId = '';

        if (Array.isArray(cur)) {
          const aid = cur[0] || '';
          const ownerId = cur[1] || '';
          fullId = (ownerId && aid) ? (ownerId + '_' + aid) : '';
          title = decodeHtml(cur[3] || '');
          artist = decodeHtml(cur[4] || '');
          const rawDur = Number(cur[5] || 0);
          duration = (Number.isFinite(rawDur) && rawDur > 0) ? rawDur : 0;
          if (cur[14]) {
            cover = typeof cur[14] === 'string' ? cur[14] : (cur[14].src || '');
          }
        } else if (typeof cur === 'object') {
          const aid = cur.id || '';
          const ownerId = cur.owner_id || '';
          fullId = cur.full_id || (ownerId && aid ? (ownerId + '_' + aid) : '');
          title = decodeHtml(cur.title || cur.name || '');
          artist = decodeHtml(cur.artist || cur.performer || cur.author || '');
          const rawDur = Number(cur.duration || 0);
          duration = (Number.isFinite(rawDur) && rawDur > 0) ? rawDur : 0;
          cover = cur.coverUrl_p || cur.coverUrl_s || cur.coverUrl_m || (cur.cover && cur.cover.src) || '';
        }

        if (artist && typeof artist === 'string') {
          const parts = artist.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
          artist = Array.from(new Set(parts)).join(', ');
        }

        if (cover && cover.indexOf(',') > -1) {
          const parts = cover.split(',');
          cover = parts[parts.length - 1];
        }

        return { fullId, title, artist, cover, duration };
      }

      function isBtnActive(btn) {
        if (!btn) return false;
        if (btn.getAttribute('aria-pressed') === 'true') return true;
        if (btn.getAttribute('aria-checked') === 'true') return true;
        if (btn.getAttribute('data-active') === 'true') return true;
        const cls = (btn.className || '') + ' ' + (btn.firstElementChild ? (btn.firstElementChild.className || '') : '');
        if (/active|selected|primary|accent|on/i.test(cls) && !cls.includes('inactive')) return true;
        const aria = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').toLowerCase();
        if (aria.includes('выключить') || aria.includes('отключить') || aria.includes('повторяется') || aria.includes('включен')) return true;
        if (aria.includes('включить') || aria.includes('выключен')) return false;
        try {
          const target = btn.querySelector('svg') || btn;
          const style = window.getComputedStyle(target);
          const color = style.color || style.fill || '';
          const parts = color.replace(/[^0-9,]/g, '').split(',');
          if (parts.length >= 3) {
            const r = parseInt(parts[0], 10);
            const b = parseInt(parts[2], 10);
            if (b > 160 && b > r + 35) return true;
          }
        } catch(e) {}
        return false;
      }

      function sendPlaylist() {
        try {
          const ap = getAp();
          let tracks = [];
          let curAudio = null;
          if (ap) {
            curAudio = typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : (ap._currentAudio || null);
          }
          const curData = extractTrackData(curAudio);
          const curTitle = curData ? (curData.title || '').toLowerCase().trim() : '';

          // 1. Gather all DOM rows directly from document
          const domRows = document.querySelectorAll(
            '.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"], [data-testid="audio_row"]'
          );
          const rowMapByFid = {};
          const rowList = [];

          for (let r = 0; r < domRows.length; r++) {
            const row = domRows[r];
            if (row.parentElement && row.parentElement.closest('.audio_row, [class*="AudioRow"], [data-testid*="audio_row"]')) {
              continue;
            }

            const fid = row.getAttribute('data-full-id') ||
                        row.getAttribute('data-audio-id') ||
                        row.getAttribute('data-id') ||
                        (row.querySelector('[data-full-id]') ? row.querySelector('[data-full-id]').getAttribute('data-full-id') : '') ||
                        (row.querySelector('[data-audio-id]') ? row.querySelector('[data-audio-id]').getAttribute('data-audio-id') : '');

            const titleEl = row.querySelector('.audio_row__title_inner, .audio_row__title, [class*="audio_row__title"], [class*="AudioRow__title"], [class*="title_inner"], [data-testid*="title"], a[href*="/audio"]');
            const artistEl = row.querySelector('.audio_row__performers, .audio_row__artists, [class*="audio_row__performers"], [class*="AudioRow__performers"], [class*="AudioRow__artist"], [class*="performers"], [data-testid*="artist"], [data-testid*="performer"], [data-testid*="author"]');
            const durEl = row.querySelector('.audio_row__duration, [class*="audio_row__duration"], [class*="AudioRow__duration"], [class*="duration"], [data-testid*="duration"]');
            const coverEl = row.querySelector('.audio_row__cover img, img.audio_row__cover, [class*="AudioRow__cover"] img, [class*="cover"] img, [class*="Cover"] img, .audio_row__cover, [class*="cover"], img');

            let coverUrl = '';
            if (coverEl) {
              if (coverEl.tagName === 'IMG' && coverEl.src && coverEl.src.indexOf('http') === 0 && coverEl.src.indexOf('data:image') === -1) {
                coverUrl = coverEl.src;
              } else if (coverEl.style && coverEl.style.backgroundImage) {
                const m = coverEl.style.backgroundImage.match(/url\(['"]?(.*?)['"]?\)/);
                if (m && m[1] && m[1].indexOf('http') === 0) coverUrl = m[1];
              }
            }

            let rawTitle = titleEl ? titleEl.textContent.trim() : '';
            if (rawTitle && /^\d+:\d+$/.test(rawTitle)) rawTitle = '';

            let rawArtist = '';
            if (artistEl) {
              const links = artistEl.querySelectorAll('a');
              if (links && links.length > 0) {
                const names = [];
                for (let k = 0; k < links.length; k++) {
                  const nt = links[k].textContent.trim();
                  if (nt && names.indexOf(nt) === -1) names.push(nt);
                }
                rawArtist = names.join(', ');
              } else {
                rawArtist = artistEl.textContent.trim();
              }
            }

            let rawDur = durEl ? durEl.textContent.trim() : '';
            if (rawDur && !/^\d+:\d+/.test(rawDur)) rawDur = '';

            if (rawTitle && !(rawTitle === 'Трек' && (!rawArtist || rawArtist === 'Исполнитель'))) {
              const rowInfo = {
                id: fid || String(r),
                title: rawTitle,
                artist: rawArtist,
                duration: rawDur,
                coverUrl: coverUrl
              };
              if (fid) rowMapByFid[fid] = rowInfo;
              rowList.push(rowInfo);
            }
          }

          // 2. Primary: if DOM rows exist, use them directly (this matches what user sees on screen)
          if (rowList.length > 0) {
            tracks = rowList.map(function(r, idx) {
              const isCur = curTitle && (r.title.toLowerCase().trim() === curTitle);
              return {
                id: r.id || String(idx),
                index: idx,
                title: r.title,
                artist: r.artist,
                duration: r.duration,
                coverUrl: r.coverUrl,
                isCurrent: !!isCur
              };
            });
          }

          // 3. Fallback: if DOM had no rows, try AP playlist
          if (tracks.length === 0 && ap) {
            const pl = (typeof ap.getCurrentPlaylist === 'function' ? ap.getCurrentPlaylist() : ap._currentPlaylist) || ap._playlist;
            if (pl) {
              const list = (typeof pl.getList === 'function' ? pl.getList() : (pl._list || pl._audios || []));
              if (Array.isArray(list) && list.length > 0) {
                const max = Math.min(list.length, 120);
                for (let idx = 0; idx < max; idx++) {
                  const item = list[idx];
                  let data = extractTrackData(item);
                  let id = Array.isArray(item) ? (item[1] + '_' + item[0]) : (item && (item.full_id || (item.owner_id + '_' + item.id)) || '');

                  if ((!data || !data.title) && pl) {
                    let enriched = null;
                    if (typeof pl.getAudio === 'function') {
                      try { enriched = pl.getAudio(item) || (id ? pl.getAudio(id) : null) || pl.getAudio(idx); } catch(e) {}
                    }
                    if ((!enriched || (Array.isArray(enriched) && !enriched[3])) && pl._audios && id && pl._audios[id]) {
                      enriched = pl._audios[id];
                    }
                    if (enriched) {
                      const ed = extractTrackData(enriched);
                      if (ed && ed.title) data = ed;
                    }
                  }

                  const titleText = (data && data.title) ? data.title.trim() : '';
                  if (!titleText || (titleText === 'Трек' && (!data.artist || data.artist === 'Исполнитель'))) {
                    continue;
                  }

                  const artistText = (data && data.artist) ? data.artist.trim() : '';
                  const durText = (data && data.duration) ? data.duration : '';
                  const coverText = (data && data.cover) ? data.cover : '';
                  const isCur = curTitle && (titleText.toLowerCase().trim() === curTitle);

                  tracks.push({
                    id: (data && data.fullId) || id || String(idx),
                    index: idx,
                    title: titleText,
                    artist: artistText,
                    duration: durText,
                    coverUrl: coverText,
                    isCurrent: !!isCur
                  });
                }
              }
            }
          }

          if (tracks.length > 0) {
            window.postMessage({
              source: 'vk-page-bridge',
              action: 'playlist-sync',
              payload: tracks
            }, '*');
          }
        } catch (e) {}
      }

      let syncCounter = 0;
      let lastBridgeTrackId = '';

      function sync() {
        const ap = getAp();
        if (!ap && !window.__activeAudio && document.querySelectorAll('audio').length === 0) return;

        try {
          const isPlaying = ap ? (typeof ap.isPlaying === 'function' ? ap.isPlaying() : (typeof ap._isPlaying !== 'undefined' ? ap._isPlaying : false)) : (window.__activeAudio ? !window.__activeAudio.paused : false);
          const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : (ap._currentAudio || null)) : null;
          const trackData = extractTrackData(cur);

          const currentTrackId = (trackData && trackData.fullId) || (trackData && ((trackData.title || '') + '---' + (trackData.artist || ''))) || '';
          let isTrackJustSwitched = false;
          if (currentTrackId && currentTrackId !== lastBridgeTrackId) {
            if (lastBridgeTrackId) {
              isTrackJustSwitched = true;
            }
            lastBridgeTrackId = currentTrackId;
          }

          let curTime = 0;
          let dur = trackData ? trackData.duration : 0;

          if (isTrackJustSwitched) {
            curTime = 0;
            if (window.__activeAudio && window.__activeAudio.currentTime > 0) {
              try { window.__activeAudio.currentTime = 0; } catch(e) {}
            }
          } else if (window.__activeAudio && window.__activeAudio.currentTime > 0) {
            curTime = window.__activeAudio.currentTime;
            if (Number.isFinite(window.__activeAudio.duration) && window.__activeAudio.duration > 0) {
              dur = window.__activeAudio.duration;
            }
          } else if (ap && ap.getProgress && dur > 0) {
            curTime = ap.getProgress() * dur;
          }
          if (!Number.isFinite(dur) || dur < 0) dur = 0;
          if (!Number.isFinite(curTime) || curTime < 0) curTime = 0;

          // Added state - only if native method exists
          let isAdded = null;
          if (ap && typeof ap.hasCurrentAudioInAudios === 'function') {
            isAdded = !!ap.hasCurrentAudioInAudios();
          }

          // Shuffle state
          let isShuffle = null;
          if (ap) {
            if (typeof ap.isShuffle === 'function') isShuffle = !!ap.isShuffle();
            else if (typeof ap._isShuffle === 'boolean') isShuffle = ap._isShuffle;
            else if (typeof ap._shuffled === 'boolean') isShuffle = ap._shuffled;
            else if (typeof ap.isShuffled === 'function') isShuffle = !!ap.isShuffled();
          }
          const domShuf = document.querySelector('[data-testid="ToggleShuffled"], button[aria-label*="перемешать" i], button[aria-label*="случайный" i], .top_audio_player_shuffle, .audio_page_player_shuffle');
          if (domShuf) {
            const isDomShuf = isBtnActive(domShuf);
            if (isShuffle === null || isDomShuf) isShuffle = isDomShuf;
          }

          // Repeat state (3 states: none, all, one)
          let repeatMode = 'none';
          if (ap) {
            const apRep = (typeof ap._repeat !== 'undefined') ? ap._repeat : (typeof ap.getRepeat === 'function' ? ap.getRepeat() : null);
            if (apRep === 2 || apRep === 'one' || apRep === 'track') {
              repeatMode = 'one';
            } else if (apRep === 1 || apRep === true || apRep === 'all' || apRep === 'playlist') {
              repeatMode = 'all';
            } else if (apRep === 0 || apRep === false || apRep === 'none') {
              repeatMode = 'none';
            }
          }
          const domRep = document.querySelector('[data-testid="AudioPlayerBlock_RepeatSwitcher"], button[aria-label*="повтор" i], .top_audio_player_repeat, .audio_page_player_repeat');
          if (domRep) {
            const isDomRepActive = isBtnActive(domRep);
            if (!isDomRepActive) {
              repeatMode = 'none';
            } else {
              const domAria = (domRep.getAttribute('aria-label') || domRep.getAttribute('title') || '').toLowerCase();
              const domCls = (domRep.className || '') + ' ' + (domRep.firstElementChild ? (domRep.firstElementChild.className || '') : '');
              const domHtml = domRep.innerHTML.toLowerCase();
              const domTxt = (domRep.textContent || '').trim();

              if (
                domTxt === '1' ||
                domAria.includes('один') ||
                domAria.includes('одного') ||
                domAria.includes('1') ||
                domAria.includes('текущ') ||
                domAria.includes('повтор трека') ||
                domAria.includes('повторять трек') ||
                domAria.includes('повтор композиции') ||
                domAria.includes('повторять этот трек') ||
                domCls.includes('one') ||
                domCls.includes('single') ||
                domRep.getAttribute('data-repeat') === 'one' ||
                domRep.getAttribute('data-repeat') === '1' ||
                domRep.getAttribute('data-mode') === 'one' ||
                domHtml.includes('repeat_one') ||
                domHtml.includes('repeatone') ||
                domHtml.includes('icon--repeat_one') ||
                domHtml.includes('icon24repeatone') ||
                domHtml.includes('icon20repeatone') ||
                domHtml.includes('icon16repeatone') ||
                domHtml.includes('m-4-2h-1v-4h-1v-1h2v5z') ||
                domRep.querySelector('[class*="one" i], [class*="One"], [data-testid*="one" i], svg[class*="one" i]')
              ) {
                repeatMode = 'one';
              } else if (repeatMode === 'none') {
                repeatMode = 'all';
              }
            }
          }

          // Volume state
          let vol = (typeof window.__currentVolume === 'number') ? window.__currentVolume : 0.8;
          if (window.__activeAudio && typeof window.__currentVolume !== 'number') {
            vol = window.__activeAudio.volume;
          } else if (ap && typeof ap.getVolume === 'function' && typeof window.__currentVolume !== 'number') {
            vol = ap.getVolume();
          }

          const syncPayload = {
            isPlaying: !!isPlaying,
            volume: vol,
            track: trackData,
            currentTime: curTime,
            duration: dur,
            repeatMode: repeatMode,
            isRepeat: (repeatMode !== 'none')
          };
          if (isAdded !== null) {
            syncPayload.isAdded = isAdded;
          }
          if (isShuffle !== null) {
            syncPayload.isShuffle = isShuffle;
          }

          window.postMessage({
            source: 'vk-page-bridge',
            action: 'track-sync',
            payload: syncPayload
          }, '*');

          if (++syncCounter % 8 === 0) {
            sendPlaylist();
          }
        } catch (e) {}
      }

      setInterval(sync, 250);

      window.addEventListener('message', function(event) {
        if (!event.data || event.data.source !== 'vk-desktop-preload') return;
        const { action, payload } = event.data;
        const ap = getAp();

        if (action === 'command' && payload) {
          const { command, args } = payload;
          if (command === 'next') {
            let handled = false;
            if (window.__vk_ms_handlers && typeof window.__vk_ms_handlers.nexttrack === 'function') {
              try { window.__vk_ms_handlers.nexttrack(); handled = true; } catch (e) {}
            }
            if (!handled && ap) {
              if (typeof ap.playNext === 'function') { ap.playNext(); handled = true; }
              else if (typeof ap.next === 'function') { ap.next(); handled = true; }
              else if (typeof ap.playNextAudio === 'function') { ap.playNextAudio(); handled = true; }
            }
          } else if (command === 'prev') {
            let handled = false;
            if (window.__vk_ms_handlers && typeof window.__vk_ms_handlers.previoustrack === 'function') {
              try { window.__vk_ms_handlers.previoustrack(); handled = true; } catch (e) {}
            }
            if (!handled && ap) {
              if (typeof ap.playPrev === 'function') { ap.playPrev(); handled = true; }
              else if (typeof ap.prev === 'function') { ap.prev(); handled = true; }
              else if (typeof ap.playPrevAudio === 'function') { ap.playPrevAudio(); handled = true; }
            }
          } else if (command === 'playPause') {
            let handled = false;
            const isPlaying = ap ? (typeof ap.isPlaying === 'function' ? ap.isPlaying() : ap._isPlaying) : (window.__activeAudio ? !window.__activeAudio.paused : false);
            if (isPlaying && window.__vk_ms_handlers && typeof window.__vk_ms_handlers.pause === 'function') {
              try { window.__vk_ms_handlers.pause(); handled = true; } catch (e) {}
            } else if (!isPlaying && window.__vk_ms_handlers && typeof window.__vk_ms_handlers.play === 'function') {
              try { window.__vk_ms_handlers.play(); handled = true; } catch (e) {}
            }
            if (!handled && ap) {
              if (typeof ap.togglePlay === 'function') { ap.togglePlay(); handled = true; }
              else if (isPlaying && typeof ap.pause === 'function') { ap.pause(); handled = true; }
              else if (!isPlaying && typeof ap.play === 'function') { ap.play(); handled = true; }
            }
            if (!handled && window.__activeAudio) {
              try {
                if (window.__activeAudio.paused) window.__activeAudio.play();
                else window.__activeAudio.pause();
              } catch (e) {}
            }
          } else if (command === 'toggleAdd') {
            let addHandled = false;
            const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : (ap._currentAudio || null)) : null;
            const isAdded = (ap && typeof ap.hasCurrentAudioInAudios === 'function') ? !!ap.hasCurrentAudioInAudios() : false;

            if (cur) {
              const aid = Array.isArray(cur) ? cur[0] : (cur.id || 0);
              const ownerId = Array.isArray(cur) ? cur[1] : (cur.owner_id || 0);
              const hash = Array.isArray(cur) ? (cur[13] || '') : (cur.action_hash || cur.add_hash || '');
              const fullId = ownerId + '_' + aid;

              if (window.AudioUtils) {
                try {
                  if (isAdded && typeof window.AudioUtils.deleteAudio === 'function') {
                    window.AudioUtils.deleteAudio(fullId, hash);
                    addHandled = true;
                  } else if (!isAdded && typeof window.AudioUtils.addAudio === 'function') {
                    window.AudioUtils.addAudio(fullId, hash);
                    addHandled = true;
                  }
                } catch(e) {}
              }

              if (!addHandled && typeof window.AudioPage === 'function') {
                try {
                  window.AudioPage().toggleAudioAction(fullId);
                  addHandled = true;
                } catch(e) {}
              }

              if (!addHandled && window.ajax && typeof window.ajax.post === 'function') {
                try {
                  const act = isAdded ? 'delete_audio' : 'add';
                  window.ajax.post('al_audio.php', { act: act, aid: aid, oid: ownerId, mid: ownerId, hash: hash });
                  addHandled = true;
                } catch(e) {}
              }
            }

            if (ap) {
              try {
                if (isAdded && typeof ap.deleteCurrentAudio === 'function') {
                  ap.deleteCurrentAudio();
                  addHandled = true;
                } else if (!isAdded && typeof ap.addCurrentAudio === 'function') {
                  ap.addCurrentAudio();
                  addHandled = true;
                } else if (typeof ap.toggleCurrentAudio === 'function') {
                  ap.toggleCurrentAudio();
                  addHandled = true;
                }
              } catch(e) {}
            }

            setTimeout(sync, 150);
          } else if (command === 'toggleShuffle') {
            if (ap && typeof ap.toggleShuffle === 'function') ap.toggleShuffle();
          } else if (command === 'toggleRepeat' || command === 'setRepeat') {
            if (ap) {
              const target = payload;
              if (target === 'none' && typeof ap._repeat !== 'undefined') {
                ap._repeat = 0;
              } else if (target === 'all' && typeof ap._repeat !== 'undefined') {
                ap._repeat = 1;
              } else if (target === 'one' && typeof ap._repeat !== 'undefined') {
                ap._repeat = 2;
              } else if (typeof ap.toggleRepeat === 'function') {
                ap.toggleRepeat();
              }
            }
          } else if (command === 'more') {
            if (ap && typeof ap.showCurrentAudioMenu === 'function') ap.showCurrentAudioMenu();
          } else if (command === 'snippet') {
            const ap = getAp();
            const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : ap._currentAudio) : null;
            let handled = false;
            if (cur) {
              const aid = Array.isArray(cur) ? cur[0] : (cur.id || 0);
              const ownerId = Array.isArray(cur) ? cur[1] : (cur.owner_id || 0);
              const fullId = ownerId + '_' + aid;
              if (window.AudioSnippet && typeof window.AudioSnippet.show === 'function') {
                try { window.AudioSnippet.show(fullId); handled = true; } catch(e) {}
              }
              if (!handled && window.AudioUtils && typeof window.AudioUtils.openSnippet === 'function') {
                try { window.AudioUtils.openSnippet(fullId); handled = true; } catch(e) {}
              }
              if (!handled && window.AudioUtils && typeof window.AudioUtils.showSnippet === 'function') {
                try { window.AudioUtils.showSnippet(fullId); handled = true; } catch(e) {}
              }
            }
            if (!handled) {
              window.postMessage({
                source: 'vk-page-bridge',
                action: 'toast',
                message: 'У этого трека нет сниппета'
              }, '*');
            }
          } else if (command === 'similar') {
            const ap = getAp();
            const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : ap._currentAudio) : null;
            let handled = false;
            if (cur) {
              const aid = Array.isArray(cur) ? cur[0] : (cur.id || 0);
              const ownerId = Array.isArray(cur) ? cur[1] : (cur.owner_id || 0);
              const fullId = ownerId + '_' + aid;
              if (window.AudioPage && typeof window.AudioPage().showSimilarAudios === 'function') {
                try { window.AudioPage().showSimilarAudios(fullId); handled = true; } catch(e) {}
              } else if (window.AudioUtils && typeof window.AudioUtils.showSimilarAudio === 'function') {
                try { window.AudioUtils.showSimilarAudio(fullId); handled = true; } catch(e) {}
              } else if (window.nav && typeof window.nav.go === 'function') {
                try { window.nav.go({ 0: 'audios' + ownerId, section: 'similar', audio_id: aid }); handled = true; } catch(e) {}
              }
            }
          } else if (command === 'album') {
            const ap = getAp();
            const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : ap._currentAudio) : null;
            let handled = false;
            if (cur) {
              let albumId = '';
              let albumOwnerId = '';
              let albumAccessHash = '';

              if (Array.isArray(cur) && cur[16] && Array.isArray(cur[16])) {
                albumId = cur[16][0];
                albumOwnerId = cur[16][1];
                albumAccessHash = cur[16][2] || '';
              } else if (typeof cur === 'object' && cur.album) {
                albumId = cur.album.id || cur.album_id;
                albumOwnerId = cur.album.owner_id || cur.album_owner_id;
                albumAccessHash = cur.album.access_hash || '';
              }

              if (albumId && albumOwnerId) {
                const albumPath = 'music/album/' + albumOwnerId + '_' + albumId + (albumAccessHash ? '_' + albumAccessHash : '');
                if (window.nav && typeof window.nav.go === 'function') {
                  try { window.nav.go(albumPath); handled = true; } catch(e) {}
                } else {
                  location.href = '/' + albumPath;
                  handled = true;
                }
              } else {
                const fullId = (Array.isArray(cur) ? cur[1] + '_' + cur[0] : (cur.owner_id + '_' + cur.id));
                if (window.AudioPage && typeof window.AudioPage().showAudioAlbum === 'function') {
                  try { window.AudioPage().showAudioAlbum(fullId); handled = true; } catch(e) {}
                } else if (window.AudioUtils && typeof window.AudioUtils.showAudioAlbum === 'function') {
                  try { window.AudioUtils.showAudioAlbum(fullId); handled = true; } catch(e) {}
                }
              }
            }
            if (!handled) {
              window.postMessage({
                source: 'vk-page-bridge',
                action: 'toast',
                message: 'У этого трека нет альбома'
              }, '*');
            }
          } else if (command === 'copy-link') {
            const ap = getAp();
            const cur = ap ? (typeof ap.getCurrentAudio === 'function' ? ap.getCurrentAudio() : ap._currentAudio) : null;
            let fullId = '';
            if (cur) {
              const aid = Array.isArray(cur) ? cur[0] : (cur.id || 0);
              const ownerId = Array.isArray(cur) ? cur[1] : (cur.owner_id || 0);
              fullId = ownerId + '_' + aid;
            }
            if (fullId) {
              window.postMessage({
                source: 'vk-page-bridge',
                action: 'copy-link-result',
                fullId: fullId
              }, '*');
            }
          } else if (command === 'lyrics') {
            if (ap && typeof ap.toggleLyrics === 'function') ap.toggleLyrics();
            else if (ap && typeof ap.showLyrics === 'function') ap.showLyrics();
          } else if (command === 'queue') {
            if (ap && typeof ap.togglePlaylist === 'function') ap.togglePlaylist();
            else if (ap && typeof ap.toggleQueue === 'function') ap.toggleQueue();
          } else if (command === 'getPlaylist') {
            sendPlaylist();
          } else if (command === 'playTrack') {
            let played = false;
            const ap = getAp();
            const pl = ap ? ((typeof ap.getCurrentPlaylist === 'function' ? ap.getCurrentPlaylist() : ap._currentPlaylist) || ap._playlist) : null;

            // 1. Try native AudioPlayer ap.play(targetAudio, pl)
            if (ap && typeof ap.play === 'function') {
              try {
                let targetAudio = null;
                if (pl) {
                  const list = (typeof pl.getList === 'function' ? pl.getList() : (pl._list || pl._audios || []));
                  if (args && typeof args.index === 'number' && Array.isArray(list) && list[args.index]) {
                    targetAudio = list[args.index];
                  }
                  if (!targetAudio && args && args.id) {
                    if (typeof pl.getAudio === 'function') {
                      try { targetAudio = pl.getAudio(args.id); } catch(e) {}
                    }
                    if (!targetAudio && pl._audios && pl._audios[args.id]) {
                      targetAudio = pl._audios[args.id];
                    }
                    if (!targetAudio && Array.isArray(list)) {
                      targetAudio = list.find(function(it) {
                        if (Array.isArray(it)) {
                          return (it[1] + '_' + it[0]) === args.id || it[0] === args.id;
                        } else if (it && typeof it === 'object') {
                          return it.full_id === args.id || (it.owner_id + '_' + it.id) === args.id || it.id === args.id;
                        }
                        return false;
                      });
                    }
                  }
                }

                if (targetAudio) {
                  ap.play(targetAudio, pl);
                  played = true;
                } else if (args && args.id) {
                  ap.play(args.id, pl);
                  played = true;
                }
              } catch(e) {}
            }

            // 2. Try window.AudioUtils
            if (!played && window.AudioUtils) {
              try {
                if (args && args.id && typeof window.AudioUtils.playAudio === 'function') {
                  window.AudioUtils.playAudio(args.id);
                  played = true;
                } else if (args && args.id && typeof window.AudioUtils.play === 'function') {
                  window.AudioUtils.play(args.id);
                  played = true;
                }
              } catch(e) {}
            }

            // 3. Try DOM click (finding by ID, title, or index)
            if (args) {
              const fullId = (args.id && args.id.indexOf('_') > -1) ? args.id : '';
              const title = (args.title || '').toLowerCase().trim();
              const index = args.index;
              let row = null;

              if (fullId) {
                row = document.querySelector(
                  '[data-full-id="' + fullId + '"], [data-audio-id="' + fullId + '"], [data-id="' + fullId + '"], .audio_row[data-full-id="' + fullId + '"]'
                );
              }
              if (!row && title) {
                const allRows = document.querySelectorAll('.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"]');
                for (let r = 0; r < allRows.length; r++) {
                  const ti = allRows[r].querySelector('.audio_row__title_inner, .audio_row__title, [class*="audio_row__title"], [class*="AudioRow__title"], [class*="title_inner"], [data-testid*="title"], a[href*="/audio"]');
                  if (ti && ti.textContent.trim().toLowerCase() === title) {
                    row = allRows[r];
                    break;
                  }
                }
              }
              if (!row && typeof index === 'number') {
                const allRows = document.querySelectorAll('.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"]');
                if (allRows && allRows[index]) {
                  row = allRows[index];
                }
              }
              if (row) {
                try { row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch(e) {}
                const playBtn = row.querySelector('.audio_row__play_btn, [class*="play_btn"], button[class*="play"], [data-action="play"], [data-testid*="play"], [aria-label*="Воспроизвести" i], [aria-label*="Слушать" i], .audio_row__cover');
                const target = playBtn || row;
                try { target.click(); } catch(e) {}
                try {
                  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                  target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                } catch(e) {}
                played = true;
              }
            }
          } else if (command === 'seek') {
            const seconds = (typeof args === 'object' && args !== null) ? args.time : args;
            const fraction = (typeof args === 'object' && args !== null) ? args.progress : null;
            let targetAudio = null;
            if (window.__activeAudio && !window.__activeAudio.paused) {
              targetAudio = window.__activeAudio;
            } else if (window.__allAudios) {
              for (let i = 0; i < window.__allAudios.length; i++) {
                const a = window.__allAudios[i];
                if (a && !a.paused && Number.isFinite(a.duration) && a.duration > 2) {
                  targetAudio = a;
                  break;
                }
              }
            }
            if (!targetAudio && window.__activeAudio) {
              targetAudio = window.__activeAudio;
            }

            const effectiveDur = (ap && typeof ap.getDuration === 'function' && ap.getDuration() > 0)
              ? ap.getDuration()
              : (targetAudio && Number.isFinite(targetAudio.duration) && targetAudio.duration > 0
                ? targetAudio.duration
                : (window.__activeAudio && Number.isFinite(window.__activeAudio.duration) && window.__activeAudio.duration > 0
                  ? window.__activeAudio.duration
                  : 0));

            const seekTime = (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0)
              ? seconds
              : (typeof fraction === 'number' && Number.isFinite(fraction) && effectiveDur > 0 ? Math.max(0, Math.min(1, fraction)) * effectiveDur : 0);

            const progress = (effectiveDur > 0)
              ? Math.max(0, Math.min(1, seekTime / effectiveDur))
              : (typeof fraction === 'number' && Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0);

            if (targetAudio) {
              try { targetAudio.currentTime = seekTime; } catch(e) {}
            }
            if (ap) {
              try {
                if (typeof ap.seekCurrent === 'function') {
                  ap.seekCurrent(progress);
                } else if (typeof ap.seek === 'function') {
                  ap.seek(progress);
                }
              } catch (e) {}
            }
            window.postMessage({
              source: 'vk-page-bridge',
              action: 'audio-time',
              currentTime: seekTime,
              duration: dur > 0 ? dur : (targetAudio ? targetAudio.duration : 0),
              volume: (typeof window.__currentVolume === 'number') ? window.__currentVolume : (targetAudio ? targetAudio.volume : 1),
              isPlaying: targetAudio ? !targetAudio.paused : true
            }, '*');
          } else if (command === 'volume') {
            const v = Math.max(0, Math.min(1, Number(args)));
            window.__currentVolume = v;

            if (window.__allAudios) {
              window.__allAudios.forEach(function(a) {
                try {
                  a.__settingVol = true;
                  a.volume = v;
                  a.muted = (v === 0);
                  a.__settingVol = false;
                } catch(e) {
                  a.__settingVol = false;
                }
              });
            }

            if (window.__activeAudio) {
              try {
                window.__activeAudio.__settingVol = true;
                window.__activeAudio.volume = v;
                window.__activeAudio.muted = (v === 0);
                window.__activeAudio.__settingVol = false;
              } catch(e) {
                window.__activeAudio.__settingVol = false;
              }
            }

            try {
              document.querySelectorAll('audio').forEach(function(a) {
                try {
                  a.__settingVol = true;
                  a.volume = v;
                  a.muted = (v === 0);
                  a.__settingVol = false;
                } catch(e) {
                  a.__settingVol = false;
                }
              });
            } catch(e) {}

            if (window.__vkAudioContexts && Array.isArray(window.__vkAudioContexts)) {
              window.__vkAudioContexts.forEach(function(ctx) {
                try {
                  if (ctx.__masterGain) {
                    ctx.__masterGain.gain.setValueAtTime(v, ctx.currentTime || 0);
                  }
                } catch(e) {}
              });
            }

            const ap = getAp();
            if (ap) {
              try {
                if (typeof ap.setVolume === 'function') ap.setVolume(v);
                if (ap._impl && typeof ap._impl.setVolume === 'function') ap._impl.setVolume(v);
                if (ap._currentAudioEl) {
                  ap._currentAudioEl.volume = v;
                  ap._currentAudioEl.muted = (v === 0);
                }
              } catch(e) {}
            }

            if (window.audioPlayer && typeof window.audioPlayer.setVolume === 'function') {
              try { window.audioPlayer.setVolume(v); } catch(e) {}
            }

            try {
              localStorage.setItem('audio_vol', String(Math.round(v * 100)));
              localStorage.setItem('ap_vol', String(v));
            } catch(e) {}

            try {
              const sliders = document.querySelectorAll('[data-testid*="VolumeSlider"], [data-testid*="volume"], [class*="VolumeSlider"], [class*="volume_slider"], .audio_page_player_volume_slider, .top_audio_player_volume_slider');
              for (const slider of sliders) {
                const amount = slider.querySelector('.ui_slider_amount, [class*="slider_amount"], [class*="Slider__amount"]');
                if (amount) amount.style.width = (v * 100) + '%';
              }
            } catch(e) {}
          }
        }
      });
    })();
  `;
  (document.head || document.documentElement).appendChild(script);
}

// 3. Receive messages from Page Bridge
window.addEventListener('message', (event) => {
  if (!event.data || event.data.source !== 'vk-page-bridge') return;
  const { action, payload, currentTime, duration, volume } = event.data;

  if (action === 'audio-beat') {
    if (typeof event.data.bass === 'number') vkGeniusState.rawBass = event.data.bass;
    if (typeof event.data.energy === 'number') vkGeniusState.rawEnergy = event.data.energy;
    return;
  }

  if (action === 'audio-time') {
    if (typeof currentTime === 'number' && Number.isFinite(currentTime) && currentTime >= 0 && currentTime < 900) {
      currentTrack.currentTime = currentTime;
    }
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
      currentTrack.duration = duration;
    }
    if (typeof volume === 'number' && Number.isFinite(volume)) {
      currentTrack.volume = volume;
    }
    updateLyricsProgressBar(currentTrack.currentTime, currentTrack.duration);
    sendTrackUpdate();
    try { vkGeniusOnTimeUpdate(currentTrack.currentTime, currentTrack.duration); } catch (e) { }
    return;
  }

  if (action === 'track-sync' && payload) {
    updateAppBackgroundAura(currentTrack.coverUrl, currentTrack.isPlaying);
    if (payload.track) {
      setTrackMetadata(payload.track.title, payload.track.artist, payload.track.cover, payload.track.fullId);
      if (typeof payload.track.duration === 'number' && Number.isFinite(payload.track.duration) && payload.track.duration > 0) {
        currentTrack.duration = payload.track.duration;
      }
    }
    if (typeof payload.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0) {
      currentTrack.duration = payload.duration;
    }
    if (typeof payload.isPlaying === 'boolean') {
      currentTrack.isPlaying = payload.isPlaying;
    }
    if (typeof payload.isAdded === 'boolean') {
      currentTrack.isAdded = payload.isAdded;
    }
    if (typeof payload.isShuffle === 'boolean') {
      currentTrack.isShuffle = payload.isShuffle;
    }
    if (payload.repeatMode) {
      currentTrack.repeatMode = payload.repeatMode;
      currentTrack.isRepeat = (payload.repeatMode !== 'none');
    } else if (typeof payload.isRepeat === 'boolean') {
      currentTrack.isRepeat = payload.isRepeat;
      currentTrack.repeatMode = payload.isRepeat ? 'all' : 'none';
    }
    if (typeof payload.volume === 'number' && Number.isFinite(payload.volume)) {
      currentTrack.volume = payload.volume;
    }
    if (payload.currentTime !== undefined && Number.isFinite(payload.currentTime) && payload.currentTime >= 0) {
      currentTrack.currentTime = payload.currentTime;
    }
    sendTrackUpdate();
    return;
  }

  if (action === 'toast' && event.data.message) {
    try { ipcRenderer.sendToHost('player:toast', event.data.message); } catch (e) { }
    try { ipcRenderer.send('player:toast', event.data.message); } catch (e) { }
    return;
  }

  if (action === 'copy-link-result' && event.data.fullId) {
    const url = 'https://vk.com/audio' + event.data.fullId;
    try { navigator.clipboard.writeText(url); } catch (e) { }
    try { ipcRenderer.sendToHost('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    try { ipcRenderer.send('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    return;
  }

  if (action === 'playlist-sync' && Array.isArray(payload)) {
    try { ipcRenderer.send('player:playlist-update', payload); } catch (e) { }
    try { ipcRenderer.sendToHost('player:playlist-update', payload); } catch (e) { }
    return;
  }
});

function sendCommandToPage(command, args) {
  window.postMessage({
    source: 'vk-desktop-preload',
    action: 'command',
    payload: { command, args }
  }, '*');
}

// 4. Clean Single-Click Dispatcher (Prevents duplicate modal instances)
function triggerClick(el) {
  if (!el) return false;
  try {
    if (typeof el.click === 'function') {
      el.click();
      return true;
    }
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  } catch (e) {
    return false;
  }
}

function isElementActive(btn) {
  if (!btn) return false;
  if (btn.getAttribute('aria-pressed') === 'true') return true;
  if (btn.getAttribute('aria-checked') === 'true') return true;
  if (btn.getAttribute('data-active') === 'true') return true;
  const cls = (btn.className || '') + ' ' + (btn.firstElementChild ? (btn.firstElementChild.className || '') : '');
  if (/active|selected|primary|accent|on/i.test(cls) && !cls.includes('inactive')) return true;
  const aria = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').toLowerCase();
  if (aria.includes('выключить') || aria.includes('отключить') || aria.includes('повторяется') || aria.includes('включен')) return true;
  if (aria.includes('включить') || aria.includes('выключен')) return false;
  try {
    const target = btn.querySelector('svg') || btn;
    const style = window.getComputedStyle(target);
    const color = style.color || style.fill || '';
    const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) {
      const r = parseInt(m[1], 10);
      const b = parseInt(m[3], 10);
      if (b > 160 && b > r + 35) return true;
    }
  } catch (e) { }
  return false;
}

function domClick(selectors) {
  for (const sel of selectors) {
    try {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (triggerClick(el)) return true;
      }
    } catch (e) { }
  }
  return false;
}

function handleNext() {
  currentTrack.currentTime = 0;
  const audios = document.querySelectorAll('audio');
  for (const a of audios) {
    if (a.paused && a.currentTime > 0) {
      try { a.currentTime = 0; } catch (e) { }
    }
  }
  const btn = document.querySelector(
    '[data-testid="audio-player-controls-forward-button"], button[aria-label*="Следующ" i], [aria-label*="Следующ" i], .top_audio_player_next, .audio_page_player_next'
  );
  if (btn) {
    btn.click();
    return;
  }
  sendCommandToPage('next');
}

function handlePrev() {
  currentTrack.currentTime = 0;
  const audios = document.querySelectorAll('audio');
  for (const a of audios) {
    if (a.paused && a.currentTime > 0) {
      try { a.currentTime = 0; } catch (e) { }
    }
  }
  const btn = document.querySelector(
    '[data-testid="audio-player-controls-backward-button"], button[aria-label*="Предыдущ" i], [aria-label*="Предыдущ" i], .top_audio_player_prev, .audio_page_player_prev'
  );
  if (btn) {
    btn.click();
    return;
  }
  sendCommandToPage('prev');
}

function handlePlayPause() {
  const btn = document.querySelector(
    '[data-testid="audio-player-controls-state-button"], button[aria-label="Пауза"], button[aria-label="Воспроизвести"], [aria-label="Пауза"], [aria-label="Воспроизвести"], .top_audio_player_play, .audio_page_player_play'
  );
  if (btn) {
    btn.click();
    return;
  }
  sendCommandToPage('playPause');
}

function handleToggleAdd() {
  const ownBtn = document.querySelector('[data-testid="MusicAudio_ToggleOwning"]');
  if (ownBtn) {
    ownBtn.click();
    return;
  }

  const curRow = document.querySelector(
    '.audio_row_current, .audio_row_playing, [class*="AudioRow--current"], [class*="AudioRow--playing"]'
  );
  if (curRow) {
    const actionBtn = curRow.querySelector(
      '.audio_row__action_add, .audio_row__action_delete, [class*="action_add"], [class*="action_delete"], [data-action="add"], [data-action="delete"]'
    );
    if (actionBtn) {
      actionBtn.click();
      return;
    }
  }

  sendCommandToPage('toggleAdd');
}

function handleToggleShuffle(explicitState) {
  if (typeof explicitState === 'boolean') {
    currentTrack.isShuffle = explicitState;
  } else {
    currentTrack.isShuffle = !currentTrack.isShuffle;
  }
  sendTrackUpdate(true);
  const btn = document.querySelector(
    '[data-testid="ToggleShuffled"], button[aria-label*="перемешать" i], button[aria-label*="случайный" i], .top_audio_player_shuffle, .audio_page_player_shuffle'
  );
  if (btn) {
    btn.click();
    return;
  }
  sendCommandToPage('toggleShuffle');
}

function handleToggleRepeat(targetMode) {
  lastRepeatToggleTime = Date.now();
  let nextMode = targetMode;
  if (nextMode !== 'none' && nextMode !== 'all' && nextMode !== 'one') {
    if (currentTrack.repeatMode === 'none') nextMode = 'all';
    else if (currentTrack.repeatMode === 'all') nextMode = 'one';
    else nextMode = 'none';
  }

  currentTrack.repeatMode = nextMode;
  currentTrack.isRepeat = (nextMode !== 'none');

  try {
    const audios = document.querySelectorAll('audio');
    audios.forEach((a) => {
      a.loop = (currentTrack.repeatMode === 'one');
    });
  } catch (e) { }

  sendTrackUpdate(true);
  const btn = document.querySelector(
    '[data-testid="AudioPlayerBlock_RepeatSwitcher"], button[aria-label*="повтор" i], .top_audio_player_repeat, .audio_page_player_repeat'
  );
  if (btn) {
    try { btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window })); } catch (e) { }
    try { btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window })); } catch (e) { }
    try { btn.click(); } catch (e) { }
  }
  sendCommandToPage('setRepeat', nextMode);
}

function handleMix() {
  domClick(['[data-testid="PlayMix"]']);
}

function handleBroadcast() {
  domClick(['[data-testid="ToggleCurrentTargets"]']);
}

// Modal debouncing & duplicate window prevention
let lastModalActionTime = 0;

function handleShare() {
  const now = Date.now();
  if (now - lastModalActionTime < 450) return;
  lastModalActionTime = now;

  // If share modal is already open, close it (toggle behavior)
  const openModal = document.querySelector('.vkuiModalCardBase, [role="dialog"]');
  if (openModal) {
    const closeBtn = document.querySelector('.vkuiModalCardBase__dismiss button, .vkuiModalDismissButton, button[aria-label*="Закрыть" i]');
    if (closeBtn) {
      closeBtn.click();
      return;
    }
  }

  domClick(['[data-testid="MusicAudio_Share"]']);
  setTimeout(styleActiveModals, 50);
  setTimeout(styleActiveModals, 150);
  setTimeout(styleActiveModals, 400);
}

function handleDislike() {
  domClick(['[data-testid="MusicAudio_ToggleDislike"]']);
}

function handleOpenTrack() {
  domClick(['[data-testid="AudioPlayerBlock_AudioTitle"]', '.top_audio_player_title']);
}

function handleOpenArtist() {
  domClick(['[data-testid="AudioPlayerBlock_Authors"]', '.top_audio_player_artist']);
}

function triggerRowMenuItem(keywords) {
  const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
  if (!curRow) return false;
  const moreBtn = curRow.querySelector('.audio_row__more, .audio_row__action_more, [data-testid*="more" i], [class*="more" i]');
  if (!moreBtn) return false;

  try {
    moreBtn.click();
    const menus = document.querySelectorAll('.ui_actions_menu, [role="menu"], [class*="ActionsMenu"], .popup_box_container');
    for (const menu of menus) {
      const items = menu.querySelectorAll('.ui_actions_menu_item, [role="menuitem"], a, button, div');
      for (const item of items) {
        const text = (item.textContent || '').toLowerCase();
        for (const kw of keywords) {
          if (text.includes(kw.toLowerCase())) {
            item.click();
            return true;
          }
        }
      }
    }
  } catch (e) { }
  return false;
}

function handleSnippet() {
  const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
  if (curRow) {
    const snipBtn = curRow.querySelector('[data-testid*="snippet" i], button[aria-label*="сниппет" i], .audio_row__action_snippet, [class*="snippet" i]');
    if (snipBtn) {
      snipBtn.click();
      return;
    }
  }

  const playerScope = document.querySelector('[data-testid="AudioPage_PlayerBlock"], [class*="AudioPlayerBlock"], .top_audio_player, .audio_page_player');
  if (playerScope) {
    const snipBtn = playerScope.querySelector('[data-testid*="snippet" i], button[aria-label*="сниппет" i], [class*="snippet" i]');
    if (snipBtn) {
      snipBtn.click();
      return;
    }
  }

  if (triggerRowMenuItem(['сниппет', 'snippet'])) {
    return;
  }

  sendCommandToPage('snippet');
}

function handleSimilar() {
  if (domClick(['[data-testid="PlayMix"]', 'button[aria-label*="похожие" i]', 'button[aria-label*="микс" i]'])) {
    return;
  }

  if (triggerRowMenuItem(['похожие', 'похожее', 'микс', 'слушать похожее'])) {
    return;
  }

  sendCommandToPage('similar');
}

function handleAlbum() {
  const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
  if (curRow) {
    const albumLink = curRow.querySelector('a[href*="/album/"], a[href*="audio_playlist"], [data-action="album"], [class*="album" i]');
    if (albumLink) {
      albumLink.click();
      return;
    }
  }

  const playerScope = document.querySelector('[data-testid="AudioPage_PlayerBlock"], [class*="AudioPlayerBlock"], .top_audio_player, .audio_page_player');
  if (playerScope) {
    const albumLink = playerScope.querySelector('a[href*="/album/"], a[href*="audio_playlist"]');
    if (albumLink) {
      albumLink.click();
      return;
    }
  }

  if (triggerRowMenuItem(['альбом', 'перейти к альбому', 'открыть альбом'])) {
    return;
  }

  sendCommandToPage('album');
}

function handleCopyLink() {
  let fullId = currentTrack.fullId || '';
  if (!fullId) {
    const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
    if (curRow) {
      fullId = curRow.getAttribute('data-full-id') || curRow.getAttribute('data-audio-id') || '';
    }
  }

  if (fullId) {
    const url = 'https://vk.com/audio' + fullId;
    try {
      navigator.clipboard.writeText(url);
    } catch (e) { }
    try { ipcRenderer.sendToHost('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    try { ipcRenderer.send('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    return;
  }

  if (triggerRowMenuItem(['ссылк', 'скопировать'])) {
    try { ipcRenderer.sendToHost('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    try { ipcRenderer.send('player:toast', 'Ссылка на трек скопирована'); } catch (e) { }
    return;
  }

  sendCommandToPage('copy-link');
}

function handleMore() {
  const now = Date.now();
  if (now - lastModalActionTime < 450) return;
  lastModalActionTime = now;

  const clicked = domClick([
    '.audio_row_current .audio_row__more',
    '.audio_row_current .audio_row__action_more',
    '.top_audio_player_more',
    'button[aria-label*="Ещё"]',
    'button[aria-label*="еще" i]'
  ]);
  if (!clicked) {
    sendCommandToPage('more');
  }
}

function dismissLyricsModal() {
  try {
    const closeBtn = document.querySelector(
      '.vkitInternalModalBox [class*="YSXSSx"], ' +
      '.vkitInternalModalBox svg.vkuiIcon--cancel_20, ' +
      '[class*="MusicLyrics"] svg.vkuiIcon--cancel_20, ' +
      '#vk-unified-lyrics-card svg.vkuiIcon--cancel_20'
    )?.closest('[class*="YSXSSx"], .vkuiInternalTappable, [class*="InternalTappable"], button, div') ||
      document.querySelector(
        '.vkitInternalModalBox button[aria-label*="Закрыть" i], ' +
        '#vk-unified-lyrics-card button[aria-label*="Закрыть" i], ' +
        '#vk-unified-lyrics-card [class*="Close"], ' +
        '#vk-unified-lyrics-card [class*="close"], ' +
        '.AudioLyricsLayer button[aria-label*="Закрыть" i], ' +
        '.AudioLyricsLayer [class*="Close"], ' +
        '.AudioLyricsLayer [class*="close"], ' +
        '[class*="AudioLyrics"] button[aria-label*="Закрыть" i], ' +
        '[class*="AudioLyrics"] [class*="Close"], ' +
        '[class*="AudioLyrics"] [class*="close"], ' +
        '.audio_lyrics_close, ' +
        '.vkuiModalDismissButton, ' +
        '.vkuiModalCardBase__dismiss button, ' +
        '.box_x_button'
      );
    if (closeBtn) {
      closeBtn.click();
    }
    // Also dispatch Escape key to VK window
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));

    // Remove any rogue backdrop
    const rogueBackdrop = document.getElementById('vk-unified-lyrics-backdrop');
    if (rogueBackdrop) rogueBackdrop.remove();

    try { vkGeniusOnLyricsModalClosed(); } catch (e) { }
  } catch (e) { }
}

function handleLyrics() {
  const now = Date.now();
  if (now - lastModalActionTime < 450) return;
  lastModalActionTime = now;

  // If lyrics modal is already open, close it (toggle behavior)
  const openModal = document.querySelector(
    '.vkitInternalModalBox:has([class*="MusicLyrics"]), .vkitInternalModalBox:has([class*="lyrics" i]), ' +
    '[class*="MusicLyricsLayout"], .AudioLyricsLayer, .AudioLyricsModal, [class*="LyricsModal"], ' +
    '.audio_lyrics_wrap, .audio_lyrics_modal, #vk-unified-lyrics-card'
  );
  if (openModal && (openModal.offsetWidth > 0 || openModal.offsetHeight > 0)) {
    dismissLyricsModal();
    return;
  }

  const clicked = domClick([
    '[data-testid="MusicAudio_OpenLyrics"]',
    '.top_audio_player_lyrics',
    'button[aria-label*="Текст" i]',
    'button[aria-label*="текст" i]',
    '.audio_page_player_lyrics'
  ]);
  if (!clicked) {
    sendCommandToPage('lyrics');
  }
  unifyLyricsModal();
  requestAnimationFrame(unifyLyricsModal);
  setTimeout(unifyLyricsModal, 20);
  setTimeout(unifyLyricsModal, 60);
  setTimeout(unifyLyricsModal, 150);
  setTimeout(unifyLyricsModal, 300);
  setTimeout(unifyLyricsModal, 600);
  setTimeout(styleActiveModals, 50);
  setTimeout(styleActiveModals, 200);
}

function handleQueue() {
  const clicked = domClick([
    '[data-testid="AudioPlayerBlock_LayoutGroups_Content"]',
    '.top_audio_player_playlist',
    '.top_audio_player_queue',
    'button[aria-label*="Очередь" i]',
    'button[aria-label*="очередь" i]'
  ]);
  if (!clicked) {
    sendCommandToPage('queue');
  }
}

// Global single-click dismiss handler for duplicate/stacked modal layers and lyrics
document.addEventListener('click', (e) => {
  // CRITICAL: NEVER dismiss lyrics modal if clicking inside an annotation box or on its close button!
  if (e.target.closest('.vk-annotation-box, .vk-annotation-x-btn, .vk-annotation-group, [class*="vk-annotation"]')) {
    return;
  }

  // If clicked on lyrics close button
  const isLyricsClose = e.target.closest(
    '.vkitInternalModalBox [class*="YSXSSx"], ' +
    '.vkitInternalModalBox svg.vkuiIcon--cancel_20, ' +
    '[class*="MusicLyrics"] svg.vkuiIcon--cancel_20, ' +
    '#vk-unified-lyrics-card svg.vkuiIcon--cancel_20, ' +
    '#vk-unified-lyrics-card button[aria-label*="Закрыть" i]:not(.vk-annotation-x-btn), ' +
    '#vk-unified-lyrics-card [class*="Close"]:not([class*="vk-annotation"]), ' +
    '#vk-unified-lyrics-card [class*="close"]:not([class*="vk-annotation"]), ' +
    '.AudioLyricsLayer [class*="Close"]:not([class*="vk-annotation"]), ' +
    '.AudioLyricsLayer [class*="close"]:not([class*="vk-annotation"]), ' +
    '.audio_lyrics_close'
  );
  if (isLyricsClose) {
    dismissLyricsModal();
    return;
  }

  // If clicked on VK's lyrics background mask or outside the card
  const isBackdropOverlay = e.target.closest(
    '[class*="vkit-saxXpp"]:has([class*="MusicLyrics"]), ' +
    '[class*="GQbrtG"]:has([class*="MusicLyrics"]), ' +
    '[class*="wVxNKr"]:has([class*="MusicLyrics"]), ' +
    '.AudioLyricsLayer__mask, .AudioLyricsLayer__backdrop, ' +
    '[class*="LyricsLayer__mask"], [class*="LyricsLayer__backdrop"], ' +
    '[class*="AudioLyrics_layer__mask"], [class*="AudioLyrics_layer__backdrop"]'
  );
  if (isBackdropOverlay && !e.target.closest('.vkitInternalModalBox, #vk-unified-lyrics-card, .AudioLyricsLayer__in, .audio_lyrics_wrap')) {
    dismissLyricsModal();
    return;
  }

  const dismissBtn = e.target.closest('.vkuiModalCardBase__dismiss, .vkuiModalDismissButton, button[aria-label*="Закрыть" i], .vkuiPopoutWrapper__overlay');
  if (dismissBtn) {
    setTimeout(() => {
      const remainingModals = document.querySelectorAll('.vkuiModalCard, [role="dialog"], .vkuiModalCardBase');
      if (remainingModals.length > 0) {
        const otherDismiss = document.querySelectorAll('.vkuiModalCardBase__dismiss button, .vkuiModalDismissButton, button[aria-label*="Закрыть" i]');
        otherDismiss.forEach(b => {
          try { b.click(); } catch (err) { }
        });
      }
    }, 60);
  }
}, true);

// Helper to parse duration strings like "2:30" or "02:30" into seconds
function parseDurationStr(str) {
  if (!str || typeof str !== 'string') return 0;
  const parts = str.trim().split(':').map(Number);
  if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

// 5. Direct DOM Playlist Scraper
function collectAndSendPlaylist() {
  try {
    const candidateRows = document.querySelectorAll(
      '.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"], [data-testid="audio_row"], [data-testid="audio-row"], [data-testid="AudioRow"]'
    );
    if (!candidateRows || candidateRows.length === 0) {
      return;
    }

    const rows = [];
    const seenEls = new Set();
    for (let i = 0; i < candidateRows.length; i++) {
      const el = candidateRows[i];
      if (el.parentElement && el.parentElement.closest('.audio_row, [class*="AudioRow"], [data-testid*="audio_row"], [data-testid="audio-row"], [data-testid="AudioRow"]')) {
        continue;
      }
      if (!seenEls.has(el)) {
        seenEls.add(el);
        rows.push(el);
      }
    }

    if (rows.length === 0) return;

    const tracks = [];
    const curTitle = (currentTrack.title || '').toLowerCase().trim();

    const max = Math.min(rows.length, 150);
    for (let i = 0; i < max; i++) {
      const row = rows[i];

      // Title
      let title = '';
      const titleSelectors = [
        '.audio_row__title_inner',
        '.audio_row__title',
        '._audio_row__title',
        '[class*="audio_row__title"]',
        '[class*="AudioRow__title"]',
        '[class*="title_inner"]',
        '[data-testid*="title"]',
        'a[href*="/audio"]',
        '.vkitTypography__accent'
      ];
      for (const sel of titleSelectors) {
        const el = row.querySelector(sel);
        if (el && el.textContent && el.textContent.trim()) {
          const t = cleanTitle(el.textContent.trim());
          if (t && !/^\d+:\d+$/.test(t)) {
            title = t;
            break;
          }
        }
      }

      if (!title || (title === 'Трек' && !row.querySelector('.audio_row__performers, [class*="performers"], [class*="artist"]'))) {
        continue;
      }

      // Artist
      let artist = '';
      const artistSelectors = [
        '.audio_row__performers',
        '.audio_row__artists',
        '[class*="audio_row__performers"]',
        '[class*="AudioRow__performers"]',
        '[class*="AudioRow__artist"]',
        '[class*="performers"]',
        '[class*="artist"]',
        '[data-testid*="artist"]',
        '[data-testid*="performer"]',
        '[data-testid*="author"]',
        'a[href*="performer="]'
      ];
      for (const sel of artistSelectors) {
        const el = row.querySelector(sel);
        if (el && el.textContent && el.textContent.trim()) {
          const links = el.querySelectorAll('a');
          if (links && links.length > 0) {
            artist = cleanArtist(Array.from(links).map(a => a.textContent.trim()).filter(Boolean).join(', '));
          } else {
            artist = cleanArtist(el.textContent.trim());
          }
          if (artist) break;
        }
      }

      // Duration
      let duration = '';
      const durEl = row.querySelector('.audio_row__duration, [class*="audio_row__duration"], [class*="AudioRow__duration"], [class*="duration"], [data-testid*="duration"]');
      if (durEl && durEl.textContent && durEl.textContent.trim()) {
        const dt = durEl.textContent.trim();
        if (/^\d+:\d+/.test(dt)) duration = dt;
      }

      // Cover
      let coverUrl = '';
      const img = row.querySelector('img.audio_row__cover, .audio_row__cover img, [class*="AudioRow__cover"] img, [class*="cover"] img, [class*="Cover"] img, img');
      if (img && img.src && img.src.startsWith('http') && !img.src.includes('data:image')) {
        coverUrl = img.src;
      } else {
        const coverDiv = row.querySelector('.audio_row__cover, [class*="cover"], [class*="Cover"]');
        if (coverDiv && coverDiv.style && coverDiv.style.backgroundImage) {
          const m = coverDiv.style.backgroundImage.match(/url\(['"]?(.*?)['"]?\)/);
          if (m && m[1] && m[1].startsWith('http')) coverUrl = m[1];
        }
      }

      // ID
      const fid = row.getAttribute('data-full-id') ||
        row.getAttribute('data-audio-id') ||
        row.getAttribute('data-id') ||
        (row.querySelector('[data-full-id]') ? row.querySelector('[data-full-id]').getAttribute('data-full-id') : '') ||
        (row.querySelector('[data-audio-id]') ? row.querySelector('[data-audio-id]').getAttribute('data-audio-id') : '') ||
        String(i);

      // Current
      const isCur = row.classList.contains('audio_row_current') ||
        row.classList.contains('audio_row_playing') ||
        /current|playing/i.test(row.className) ||
        (curTitle && title.toLowerCase() === curTitle);

      tracks.push({
        id: fid,
        index: i,
        title: title,
        artist: artist,
        duration: duration,
        coverUrl: coverUrl,
        isCurrent: !!isCur
      });
    }

    if (tracks.length > 0) {
      try { ipcRenderer.send('player:playlist-update', tracks); } catch (e) { }
      try { ipcRenderer.sendToHost('player:playlist-update', tracks); } catch (e) { }
    }
  } catch (e) { }
}

// 6. Scrape DOM
let __debugLogged = false;
function scrapeDOM() {
  if (!__debugLogged) {
    __debugLogged = true;
    try {
      const testIds = Array.from(document.querySelectorAll('[data-testid]')).map(el => el.getAttribute('data-testid'));
      console.log('[DEBUG_VK_TESTIDS]', JSON.stringify(Array.from(new Set(testIds)).slice(0, 50)));

      const audioClasses = Array.from(document.querySelectorAll('*'))
        .map(el => el.className)
        .filter(c => typeof c === 'string' && /audio|track|row/i.test(c))
        .map(c => c.split(' ')[0]);
      console.log('[DEBUG_VK_CLASSES]', JSON.stringify(Array.from(new Set(audioClasses)).slice(0, 50)));
    } catch (e) {
      console.log('[DEBUG_VK_ERROR]', e.message);
    }
  }

  // Title
  let domTitle = '';
  const directTitle = document.querySelector('[data-testid="AudioPlayerBlock_AudioTitle"]');
  if (directTitle && directTitle.textContent && directTitle.textContent.trim()) {
    domTitle = directTitle.textContent.trim();
  } else {
    const titleSelectors = [
      '.audio_page_player_title',
      '[class*="audio_page_player_title"]',
      '[class*="AudioPlayerBlock__title"]',
      '.top_audio_player_title',
      '.audio_row_current .audio_row__title_inner',
      '.audio_row_playing .audio_row__title_inner'
    ];
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        domTitle = el.textContent.trim();
        break;
      }
    }
  }

  // Artist (deduplicated to prevent repeating names)
  let domArtist = '';
  const directAuthorsWrap = document.querySelector('[data-testid="AudioPlayerBlock_Authors"]');
  if (directAuthorsWrap) {
    const links = directAuthorsWrap.querySelectorAll('a');
    if (links && links.length > 0) {
      domArtist = Array.from(links).map(a => a.textContent.trim()).filter(Boolean).join(', ');
    } else {
      domArtist = directAuthorsWrap.textContent.trim();
    }
  } else {
    const artistSelectors = [
      '.audio_page_player_artist',
      '.audio_page_player_performer',
      '[class*="AudioPlayerBlock__artist"]',
      '.top_audio_player_artist',
      '.audio_row_current .audio_row__performers',
      '.audio_row_playing .audio_row__performers'
    ];
    for (const sel of artistSelectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        domArtist = el.textContent.trim();
        break;
      }
    }
  }

  // Cover
  let domCover = '';
  const directCover = document.querySelector('[data-testid="AudioPlayerBlock_AudioCover"] img, [data-testid="audioplayerplaybackbody-cover"] img');
  if (directCover && directCover.src && directCover.src.startsWith('http')) {
    domCover = directCover.src;
  } else {
    const coverSelectors = [
      '.audio_page_player_track_cover',
      '[class*="AudioPlayerBlock__cover"] img',
      '.audio_row_current .audio_row__cover',
      '.audio_row_playing .audio_row__cover',
      '.top_audio_player_cover'
    ];
    for (const sel of coverSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        if (el.tagName === 'IMG' && el.src && el.src.startsWith('http')) {
          domCover = el.src;
          break;
        }
        if (el.style && el.style.backgroundImage) {
          const m = el.style.backgroundImage.match(/url\(['"]?(.*?)['"]?\)/);
          if (m && m[1] && m[1].startsWith('http')) {
            domCover = m[1];
            break;
          }
        }
      }
    }
  }

  // Reconcile metadata stably
  let domFullId = '';
  const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
  if (curRow) {
    domFullId = curRow.getAttribute('data-full-id') || curRow.getAttribute('data-audio-id') || '';
  }
  setTrackMetadata(domTitle, domArtist, domCover, domFullId);

  // Playing state
  const stateBtn = document.querySelector('[data-testid="audio-player-controls-state-button"]');
  if (stateBtn) {
    const txt = stateBtn.textContent || stateBtn.getAttribute('aria-label') || '';
    if (txt.includes('Приостановить') || txt.includes('Пауза')) {
      currentTrack.isPlaying = true;
    } else if (txt.includes('Слушать') || txt.includes('Воспроизвести')) {
      currentTrack.isPlaying = false;
    }
  } else {
    const isPauseBtn = !!document.querySelector(
      '.top_audio_player_playing, .audio_page_player_playing, button[aria-label="Пауза"], [data-action="pause"]'
    );
    if (isPauseBtn) currentTrack.isPlaying = true;
  }

  // Always query active <audio> element directly for real-time currentTime, duration & volume
  const allAudios = document.querySelectorAll('audio');
  for (const a of allAudios) {
    if (Number.isFinite(a.duration) && a.duration > 2) {
      if (!a.paused || currentTrack.duration === 0) {
        if (Number.isFinite(a.currentTime) && a.currentTime >= 0) {
          currentTrack.currentTime = a.currentTime;
        }
        currentTrack.duration = a.duration;
        if (typeof currentTrack.volume === 'number' && Number.isFinite(currentTrack.volume)) {
          try {
            a.volume = currentTrack.volume;
            a.muted = (currentTrack.volume === 0);
          } catch (e) { }
        }
        if (!a.paused) currentTrack.isPlaying = true;
        break;
      }
    }
  }

  // If duration is still 0, parse it from DOM track row or VK player time display
  if (currentTrack.duration === 0) {
    const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
    if (curRow) {
      const durEl = curRow.querySelector('.audio_row__duration, [class*="audio_row__duration"], [class*="AudioRow__duration"]');
      if (durEl && durEl.textContent) {
        const parsed = parseDurationStr(durEl.textContent);
        if (parsed > 0) currentTrack.duration = parsed;
      }
    }
  }

  // Added state (strictly scoped to current player block or currently playing track row to prevent heart flickering)
  const playerScope = document.querySelector('[data-testid="AudioPage_PlayerBlock"], [class*="AudioPlayerBlock"], .top_audio_player, .audio_page_player');
  const ownBtn = playerScope ? playerScope.querySelector('[data-testid="MusicAudio_ToggleOwning"], button[aria-label*="моей музыки" i], button[aria-label*="мою музыку" i], .top_audio_player_add, .audio_page_player_add') : null;
  if (ownBtn) {
    const txt = ownBtn.textContent || ownBtn.getAttribute('aria-label') || '';
    if (txt.includes('Удалить') || txt.includes('из моей музыки') || ownBtn.classList.contains('top_audio_player_btn--added')) {
      currentTrack.isAdded = true;
    } else if (txt.includes('Добавить') || txt.includes('в мою музыку')) {
      currentTrack.isAdded = false;
    }
  } else {
    const curRow = document.querySelector('.audio_row_current, .audio_row_playing');
    if (curRow) {
      const addBtn = curRow.querySelector('.audio_row__action_add, .audio_row__action_delete');
      if (addBtn) {
        const aria = addBtn.getAttribute('aria-label') || '';
        if (aria.includes('из моей музыки') || addBtn.classList.contains('audio_row__action_delete')) {
          currentTrack.isAdded = true;
        } else if (aria.includes('Добавить в мою музыку') || addBtn.classList.contains('audio_row__action_add')) {
          currentTrack.isAdded = false;
        }
      }
    }
  }

  // Shuffle, Repeat & Broadcast states
  const shufBtn = document.querySelector('[data-testid="ToggleShuffled"], button[aria-label*="перемешать" i], button[aria-label*="случайный" i], .top_audio_player_shuffle, .audio_page_player_shuffle');
  if (shufBtn) {
    if (isElementActive(shufBtn)) {
      currentTrack.isShuffle = true;
    }
  }

  if (Date.now() - lastRepeatToggleTime > 2000) {
    const repBtn = document.querySelector('[data-testid="AudioPlayerBlock_RepeatSwitcher"], button[aria-label*="повтор" i], .top_audio_player_repeat, .audio_page_player_repeat');
    if (repBtn) {
      if (!isElementActive(repBtn)) {
        currentTrack.isRepeat = false;
        currentTrack.repeatMode = 'none';
      } else {
        currentTrack.isRepeat = true;
        const aria = (repBtn.getAttribute('aria-label') || repBtn.getAttribute('title') || '').toLowerCase();
        const cls = (repBtn.className || '') + ' ' + (repBtn.firstElementChild ? (repBtn.firstElementChild.className || '') : '');
        const html = repBtn.innerHTML.toLowerCase();
        const txt = (repBtn.textContent || '').trim();

        if (
          txt === '1' ||
          aria.includes('один') ||
          aria.includes('одного') ||
          aria.includes('1') ||
          aria.includes('текущ') ||
          aria.includes('повтор трека') ||
          aria.includes('повторять трек') ||
          aria.includes('повтор композиции') ||
          aria.includes('повторять этот трек') ||
          cls.includes('one') ||
          cls.includes('single') ||
          repBtn.getAttribute('data-repeat') === 'one' ||
          repBtn.getAttribute('data-repeat') === '1' ||
          repBtn.getAttribute('data-mode') === 'one' ||
          html.includes('repeat_one') ||
          html.includes('repeatone') ||
          html.includes('icon--repeat_one') ||
          html.includes('icon24repeatone') ||
          html.includes('icon20repeatone') ||
          html.includes('icon16repeatone') ||
          html.includes('m-4-2h-1v-4h-1v-1h2v5z') ||
          repBtn.querySelector('[class*="one" i], [class*="One"], [data-testid*="one" i], svg[class*="one" i]')
        ) {
          currentTrack.repeatMode = 'one';
        } else {
          currentTrack.repeatMode = 'all';
        }
      }
    }
  }

  // Always keep audio.loop strictly in sync with repeatMode 'one'
  try {
    const audios = document.querySelectorAll('audio');
    for (const a of audios) {
      a.loop = (currentTrack.repeatMode === 'one');
    }
  } catch (e) { }

  const bcastBtn = document.querySelector('[data-testid="ToggleCurrentTargets"]');
  if (bcastBtn) {
    currentTrack.isBroadcast = bcastBtn.getAttribute('aria-pressed') === 'true' || bcastBtn.className.includes('active') || bcastBtn.className.includes('Selected');
  }
  try {
    updateAppBackgroundAura(currentTrack.coverUrl, currentTrack.isPlaying);
  } catch (e) { }
}

// 7. Hook Audio Elements & Ad Suppression
let lastHookAudio = null;
let lastHookSrc = '';

function hookAudio() {
  document.addEventListener('loadstart', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      const curSrc = audio.src || audio.currentSrc || '';
      if (audio.__lastHookSrc && curSrc && audio.__lastHookSrc !== curSrc) {
        audio.__lastHookSrc = curSrc;
        currentTrack.currentTime = 0;
        try { audio.currentTime = 0; } catch (e) { }
      } else if (!audio.__lastHookSrc && curSrc) {
        audio.__lastHookSrc = curSrc;
      }
    }
  }, true);

  document.addEventListener('loadedmetadata', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      const curSrc = audio.src || audio.currentSrc || '';
      if (audio.__lastHookSrc && curSrc && audio.__lastHookSrc !== curSrc) {
        audio.__lastHookSrc = curSrc;
        currentTrack.currentTime = 0;
        try { audio.currentTime = 0; } catch (e) { }
      }
    }
  }, true);

  document.addEventListener('play', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      if (audio.src && (audio.src.includes('/ad/') || audio.src.includes('audio_ad') || audio.src.includes('mradx'))) {
        audio.currentTime = audio.duration || 999;
      } else {
        const curSrc = audio.src || audio.currentSrc || '';
        const isTrackChange = (lastHookAudio && lastHookAudio !== audio) || (lastHookSrc && curSrc && lastHookSrc !== curSrc);
        lastHookAudio = audio;
        if (curSrc) lastHookSrc = curSrc;

        if (isTrackChange) {
          currentTrack.currentTime = 0;
          if (audio.currentTime > 0.5) {
            try { audio.currentTime = 0; } catch (e) { }
          }
        } else if (audio.__lastHookSrc && curSrc && audio.__lastHookSrc !== curSrc) {
          audio.__lastHookSrc = curSrc;
          currentTrack.currentTime = 0;
        } else if (!audio.__lastHookSrc && curSrc) {
          audio.__lastHookSrc = curSrc;
        }
        currentTrack.isPlaying = true;
        if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 2) {
          currentTrack.duration = audio.duration;
        }
        sendTrackUpdate(true);
      }
    }
  }, true);

  document.addEventListener('pause', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 2) {
        currentTrack.isPlaying = false;
        sendTrackUpdate(true);
      }
    }
  }, true);

  document.addEventListener('timeupdate', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 2 && !audio.paused) {
        if (Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
          currentTrack.currentTime = audio.currentTime;
        }
        currentTrack.duration = audio.duration;
        sendTrackUpdate();
      }
    }
  }, true);

  document.addEventListener('ended', (e) => {
    if (e.target && e.target.tagName === 'AUDIO') {
      const audio = e.target;
      if (currentTrack.repeatMode === 'one') {
        try {
          audio.currentTime = 0;
          audio.play().catch(() => { });
        } catch (err) { }
      }
    }
  }, true);
}

// 8. Hook MediaSession
function hookMediaSession() {
  if (!navigator.mediaSession) return;

  try {
    const origSetMetadata = Object.getOwnPropertyDescriptor(MediaSession.prototype, 'metadata').set;
    Object.defineProperty(navigator.mediaSession, 'metadata', {
      set: function (metadata) {
        if (metadata) {
          let artworkSrc = '';
          if (metadata.artwork && metadata.artwork.length > 0) {
            artworkSrc = metadata.artwork[metadata.artwork.length - 1].src || '';
          }
          setTrackMetadata(metadata.title, metadata.artist, artworkSrc);
          if (metadata.album) currentTrack.album = metadata.album;
          sendTrackUpdate(true);
        }
        return origSetMetadata.call(this, metadata);
      },
      get: function () {
        return Object.getOwnPropertyDescriptor(MediaSession.prototype, 'metadata').get.call(this);
      }
    });

    const origSetState = Object.getOwnPropertyDescriptor(MediaSession.prototype, 'playbackState').set;
    Object.defineProperty(navigator.mediaSession, 'playbackState', {
      set: function (state) {
        currentTrack.isPlaying = (state === 'playing');
        sendTrackUpdate(true);
        return origSetState.call(this, state);
      },
      get: function () {
        return Object.getOwnPropertyDescriptor(MediaSession.prototype, 'playbackState').get.call(this);
      }
    });
  } catch (e) { }
}

// 9. IPC Commands from Main process
ipcRenderer.on('command:play-pause', () => handlePlayPause());
ipcRenderer.on('command:play', () => sendCommandToPage('play'));
ipcRenderer.on('command:pause', () => sendCommandToPage('pause'));
ipcRenderer.on('command:next', () => handleNext());
ipcRenderer.on('command:prev', () => handlePrev());
ipcRenderer.on('command:toggle-add', () => handleToggleAdd());
ipcRenderer.on('command:toggle-shuffle', (event, explicitState) => handleToggleShuffle(explicitState));
ipcRenderer.on('command:toggle-repeat', (event, explicitState) => handleToggleRepeat(explicitState));
ipcRenderer.on('command:mix', () => handleMix());
ipcRenderer.on('command:broadcast', () => handleBroadcast());
ipcRenderer.on('command:share', () => handleShare());
ipcRenderer.on('command:dislike', () => handleDislike());
ipcRenderer.on('command:open-track', () => handleOpenTrack());
ipcRenderer.on('command:open-artist', () => handleOpenArtist());
ipcRenderer.on('command:more', () => handleMore());
ipcRenderer.on('command:snippet', () => handleSnippet());
ipcRenderer.on('command:similar', () => handleSimilar());
ipcRenderer.on('command:album', () => handleAlbum());
ipcRenderer.on('command:copy-link', () => handleCopyLink());
ipcRenderer.on('command:lyrics', () => handleLyrics());
ipcRenderer.on('command:queue', () => handleQueue());
ipcRenderer.on('command:get-playlist', () => {
  collectAndSendPlaylist();
  sendCommandToPage('getPlaylist');
});
ipcRenderer.on('command:play-track', (event, args) => {
  currentTrack.currentTime = 0;
  const audios = document.querySelectorAll('audio');
  for (const a of audios) {
    if (a.paused && a.currentTime > 0) {
      try { a.currentTime = 0; } catch (e) { }
    }
  }
  sendCommandToPage('playTrack', args);
  if (args) {
    const fullId = (args.id && args.id.indexOf('_') > -1) ? args.id : '';
    const title = (args.title || '').toLowerCase().trim();
    const index = args.index;
    let row = null;

    if (fullId) {
      row = document.querySelector(
        `[data-full-id="${fullId}"], [data-audio-id="${fullId}"], [data-id="${fullId}"], .audio_row[data-full-id="${fullId}"]`
      );
    }
    if (!row && title) {
      const allRows = document.querySelectorAll('.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"]');
      for (const r of allRows) {
        const ti = r.querySelector('.audio_row__title_inner, .audio_row__title, [class*="audio_row__title"], [class*="AudioRow__title"], [class*="title_inner"], [data-testid*="title"], a[href*="/audio"]');
        if (ti && ti.textContent.trim().toLowerCase() === title) {
          row = r;
          break;
        }
      }
    }
    if (!row && typeof index === 'number') {
      const allRows = document.querySelectorAll('.audio_row, [class*="audio_row"], [class*="AudioRow"], [data-testid*="audio_row"]');
      if (allRows && allRows[index]) {
        row = allRows[index];
      }
    }
    if (row) {
      try { row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { }
      const playBtn = row.querySelector('.audio_row__play_btn, [class*="play_btn"], button[class*="play"], [data-action="play"], [data-testid*="play"], [aria-label*="Воспроизвести" i], [aria-label*="Слушать" i], .audio_row__cover');
      const target = playBtn || row;
      try { target.click(); } catch (e) { }
      try {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      } catch (e) { }
    }
  }
});
ipcRenderer.on('command:seek', (event, args) => {
  const seconds = (typeof args === 'object' && args !== null) ? args.time : args;
  const fraction = (typeof args === 'object' && args !== null) ? args.progress : 0;
  if (typeof seconds === 'number') {
    currentTrack.currentTime = seconds;
    let targetAudio = null;
    const audios = document.querySelectorAll('audio');
    for (const a of audios) {
      if (!a.paused && Number.isFinite(a.duration) && a.duration > 2) {
        targetAudio = a;
        break;
      }
    }
    if (!targetAudio) {
      for (const a of audios) {
        if (Number.isFinite(a.duration) && a.duration > 2) {
          if (currentTrack.duration > 0 && Math.abs(a.duration - currentTrack.duration) < 2) {
            targetAudio = a;
            break;
          }
        }
      }
    }
    if (targetAudio) {
      try { targetAudio.currentTime = seconds; } catch (e) { }
    }
  }
  // Click on VK timeline in DOM if available
  const timeline = document.querySelector('[data-testid="AudioPlayerBlock_PlaybackLine"], [data-testid="AudioPlayerBlock_Slider"], .audio_page_player_track_slider, .top_audio_player_slider');
  if (timeline) {
    const rect = timeline.getBoundingClientRect();
    const clientX = rect.left + (rect.width * fraction);
    const clientY = rect.top + (rect.height / 2);
    timeline.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX, clientY }));
    timeline.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX, clientY }));
    timeline.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
  }
  sendCommandToPage('seek', args);
  sendTrackUpdate(true);
});
ipcRenderer.on('command:volume', (event, vol) => {
  const v = Math.max(0, Math.min(1, Number(vol)));
  currentTrack.volume = v;
  const audios = document.querySelectorAll('audio');
  for (const a of audios) {
    try {
      a.volume = v;
      a.muted = (v === 0);
    } catch (e) { }
  }
  sendCommandToPage('volume', v);
  // Preserves volume without forcing redundant track updates on every slider tick
});

// MutationObserver debounced to prevent lag or CPU spikes
let observerDebounceTimer = null;
const domObserver = new MutationObserver(() => {
  if (observerDebounceTimer) return;
  observerDebounceTimer = setTimeout(() => {
    observerDebounceTimer = null;
    ensureInjectedStyle();
    pruneSidebarAndFixLayout();
    styleActiveModals();
  }, 150);
});

if (document.documentElement) {
  domObserver.observe(document.documentElement, { childList: true, subtree: true });
}

// Regular lightweight polling (500ms) for track updates and playlist
let pollCounter = 0;
setInterval(() => {
  if (!document.getElementById('vk-desktop-page-bridge')) {
    injectPageBridge();
  }
  scrapeDOM();
  sendTrackUpdate();
  styleActiveModals();
  applyGlassToCatalogSections();
  if (++pollCounter % 3 === 0) {
    collectAndSendPlaylist();
  }
}, 500);

// Initialize immediately and on DOMContentLoaded
function initAll() {
  ensureInjectedStyle();
  pruneSidebarAndFixLayout();
  styleActiveModals();
  applyGlassToCatalogSections();
  alignAndFixPlaylistMenu();
  injectPageBridge();
  hookAudio();
  hookMediaSession();
  scrapeDOM();
  collectAndSendPlaylist();
  sendTrackUpdate(true);
}

// Global click/pointer listener to align playlist menu and update VK Mix modal immediately
if (typeof document !== 'undefined') {
  document.addEventListener('click', () => {
    setTimeout(alignAndFixPlaylistMenu, 10);
    setTimeout(alignAndFixPlaylistMenu, 60);
    setTimeout(alignAndFixPlaylistMenu, 150);
    setTimeout(alignAndFixPlaylistMenu, 300);
    setTimeout(enhanceVkMixModal, 20);
    setTimeout(enhanceVkMixModal, 80);
    setTimeout(enhanceVkMixModal, 200);
  }, true);
}

if (document.documentElement || document.head) {
  initAll();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initAll);
} else {
  initAll();
}
