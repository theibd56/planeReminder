const MESSAGE_SOURCE = 'plane-reminder';
const OVERLAY_SESSION_KEY_PREFIX = 'overlay:';
const REMOTE_ANIMATION_READY_TIMEOUT_MILLISECONDS = 4000;

function notifyPageThatFlightFinished() {
  window.parent.postMessage({ source: MESSAGE_SOURCE, type: 'flight-finished' }, '*');
}

function getAllowedRemoteAnimationUrl(configuredUrl) {
  try {
    const parsedUrl = new URL(configuredUrl);
    const isSecureOrLocal = parsedUrl.protocol === 'https:' || parsedUrl.hostname === 'localhost';
    return isSecureOrLocal ? parsedUrl : null;
  } catch {
    return null;
  }
}

/**
 * Load the animation for this session and share its announcement with the selected frame.
 * @returns {Promise<void>}
 */
async function startOverlay() {
  const key = location.hash.slice(1);
  const overlaySessionKey = OVERLAY_SESSION_KEY_PREFIX + key;
  const { [overlaySessionKey]: announcement } = await chrome.storage.session.get(overlaySessionKey);
  if (!announcement || announcement.expiresAt <= Date.now()) {
    notifyPageThatFlightFinished();
    return;
  }

  const bundledAnimationUrl = chrome.runtime.getURL('overlay/plane.html');
  const remoteAnimationUrl = announcement.isCalendar ? null : getAllowedRemoteAnimationUrl(announcement.planeAnimationUrl);

  const animationFrame = document.createElement('iframe');
  animationFrame.setAttribute('allowtransparency', 'true');
  document.body.appendChild(animationFrame);

  let animationFrameOrigin = location.origin;
  let isAnimationReady = false;
  let fallbackTimerId = null;

  /** @param {string} animationUrl Animation address. @param {string} origin Allowed message origin. @returns {void} */
  const loadAnimation = (animationUrl, origin) => {
    animationFrameOrigin = origin;
    animationFrame.src = animationUrl;
  };

  window.addEventListener('message', (messageEvent) => {
    const isMessageFromAnimation =
      messageEvent.source === animationFrame.contentWindow
      && messageEvent.origin === animationFrameOrigin
      && messageEvent.data?.source === MESSAGE_SOURCE;
    if (!isMessageFromAnimation) return;

    if (messageEvent.data.type === 'animation-ready' && !isAnimationReady) {
      isAnimationReady = true;
      clearTimeout(fallbackTimerId);
      const { reminderKind, meetingTitle, meetingTime, bannerLabel, planeTheme } = announcement;
      animationFrame.contentWindow.postMessage(
        { source: MESSAGE_SOURCE, type: 'start-flight', reminderKind, meetingTitle, meetingTime, bannerLabel, planeTheme },
        animationFrameOrigin,
      );
      if (announcement.isCalendar) {
        void chrome.runtime.sendMessage({ type: 'calendar-overlay-ready', key }).catch(() => {});
      }
    } else if (messageEvent.data.type === 'flight-finished') {
      notifyPageThatFlightFinished();
    }
  });

  if (remoteAnimationUrl) {
    loadAnimation(remoteAnimationUrl.href, remoteAnimationUrl.origin);
    fallbackTimerId = setTimeout(() => {
      if (!isAnimationReady) loadAnimation(bundledAnimationUrl, location.origin);
    }, REMOTE_ANIMATION_READY_TIMEOUT_MILLISECONDS);
  } else {
    loadAnimation(bundledAnimationUrl, location.origin);
  }
}

startOverlay();
