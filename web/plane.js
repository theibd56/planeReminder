(() => {
  const MESSAGE_SOURCE = 'plane-reminder';
  const REMINDER_KIND_AT_START = 'at-start';
  const REMINDER_KIND_BEFORE_START = 'before-start';

  const THEME_VIEWBOX_WIDTH = 120;
  const DEFAULT_ROPE_GAP_PX = 34;
  const BANNER_DROP_BELOW_PATH_PX = 8;
  const FLIGHT_START_OFFSET_PX = 120;
  const FLIGHT_EXIT_MARGIN_PX = 80;
  const HEADING_SAMPLE_DISTANCE_PX = 3;
  const PIXEL_GRID_PX = 4;
  // The banner always follows a gentle wave, even when the aircraft zigzags or bobs, so its text stays readable.
  const BANNER_MINIMUM_WAVE_LENGTH_PX = 420;
  const MAXIMUM_SNOWFLAKES = 160;
  const REDUCED_MOTION_DISPLAY_MILLISECONDS = 6000;
  const MAXIMUM_TITLE_LENGTH = 140;
  const MAXIMUM_TIME_LENGTH = 20;
  const MAXIMUM_BANNER_LABEL_LENGTH = 40;
  const GARLAND_COLORS = ['#ff5252', '#ffd740', '#69f0ae', '#40c4ff'];

  const DEMO_TEXT_BY_LANGUAGE = {
    ru: { [REMINDER_KIND_BEFORE_START]: 'Через 10 мин', [REMINDER_KIND_AT_START]: 'Начинается', meetingTitle: 'Созвон с командой' },
    en: { [REMINDER_KIND_BEFORE_START]: 'In 10 min', [REMINDER_KIND_AT_START]: 'Starting', meetingTitle: 'Team call' },
    zh: { [REMINDER_KIND_BEFORE_START]: '10 分钟后', [REMINDER_KIND_AT_START]: '即将开始', meetingTitle: '团队会议' },
  };

  const planeElement = document.getElementById('plane');
  const bannerElement = document.getElementById('reminder-banner');
  const ropeCanvas = document.getElementById('rope-canvas');
  const drawingContext = ropeCanvas.getContext('2d');
  const isEmbeddedInFrame = window.parent !== window;
  const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let isFlightInProgress = false;
  let flightCounter = 0;

  function notifyParentWindow(messageType) {
    if (isEmbeddedInFrame) window.parent.postMessage({ source: MESSAGE_SOURCE, type: messageType }, '*');
  }

  function fillBanner({ reminderKind, meetingTitle, meetingTime, bannerLabel }, theme) {
    bannerElement.className = `banner b-${theme.id}`;
    bannerElement.classList.toggle('is-at-start', reminderKind === REMINDER_KIND_AT_START);
    bannerElement.querySelector('.banner__label').textContent = bannerLabel;
    bannerElement.querySelector('.banner__title').textContent = meetingTitle;
    bannerElement.querySelector('.banner__time').textContent = meetingTime;
  }

  function dressPlane(theme) {
    const [planeWidth, planeHeight] = theme.size;
    flightCounter += 1;
    // Theme markup is static data from themes.js; the prefix keeps its gradient ids unique.
    planeElement.innerHTML = theme.svg(`flight${flightCounter}-`);
    planeElement.style.width = `${planeWidth}px`;
    planeElement.style.height = `${planeHeight}px`;
    planeElement.style.transformOrigin = `${planeWidth / 2}px ${planeHeight / 2}px`;
  }

  function resizeCanvasToViewport() {
    const devicePixelRatio = window.devicePixelRatio || 1;
    ropeCanvas.width = innerWidth * devicePixelRatio;
    ropeCanvas.height = innerHeight * devicePixelRatio;
    ropeCanvas.style.width = `${innerWidth}px`;
    ropeCanvas.style.height = `${innerHeight}px`;
    drawingContext.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  }

  function createFlightPath(theme, viewportHeight, passIndex) {
    const waveAmplitude = Math.min((theme.wave ?? 12) * 1.4, viewportHeight * 0.05);
    const waveLength = theme.waveLen || 420;
    const baselineY = Math.max(80, viewportHeight * 0.18) + passIndex * Math.min(200, viewportHeight * 0.28);
    const wavePhase = passIndex * Math.PI;
    return (traveledDistance) => ({
      x: traveledDistance - FLIGHT_START_OFFSET_PX,
      y: baselineY + waveAmplitude * Math.sin(traveledDistance / waveLength + wavePhase),
    });
  }

  const clampValue = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
  const snapToPixelGrid = (value) => Math.round(value / PIXEL_GRID_PX) * PIXEL_GRID_PX;

  const rotatePoint = (pointX, pointY, angleRadians) => ({
    x: pointX * Math.cos(angleRadians) - pointY * Math.sin(angleRadians),
    y: pointX * Math.sin(angleRadians) + pointY * Math.cos(angleRadians),
  });

  function getHeadingAngle(getPointAtDistance, traveledDistance) {
    const pointBehind = getPointAtDistance(traveledDistance - HEADING_SAMPLE_DISTANCE_PX);
    const pointAhead = getPointAtDistance(traveledDistance + HEADING_SAMPLE_DISTANCE_PX);
    return Math.atan2(pointAhead.y - pointBehind.y, pointAhead.x - pointBehind.x);
  }

  function drawRopes(theme, planeTailPoint, bannerAnchorPoint, bannerTiltRadians, bannerHeight, timestamp) {
    const rope = theme.rope;
    const bannerCorners = [-bannerHeight * 0.38, bannerHeight * 0.38].map((cornerOffsetY) => {
      const rotatedCornerOffset = rotatePoint(0, cornerOffsetY, bannerTiltRadians);
      return { x: bannerAnchorPoint.x + rotatedCornerOffset.x, y: bannerAnchorPoint.y + rotatedCornerOffset.y };
    });
    const getSagControlPoint = (corner) => ({
      x: (planeTailPoint.x + bannerAnchorPoint.x) / 2,
      y: (planeTailPoint.y + corner.y) / 2 + (rope.sag ?? 4),
    });

    for (const { color, width, dash, glow } of rope.strokes) {
      drawingContext.save();
      drawingContext.strokeStyle = color;
      drawingContext.lineWidth = width;
      drawingContext.setLineDash(dash || []);
      if (glow) {
        drawingContext.shadowColor = glow;
        drawingContext.shadowBlur = 10;
      }
      for (const corner of bannerCorners) {
        drawingContext.beginPath();
        drawingContext.moveTo(planeTailPoint.x, planeTailPoint.y);
        if (rope.straight) {
          drawingContext.lineTo(corner.x, corner.y);
        } else {
          const sagControlPoint = getSagControlPoint(corner);
          drawingContext.quadraticCurveTo(sagControlPoint.x, sagControlPoint.y, corner.x, corner.y);
        }
        drawingContext.stroke();
      }
      drawingContext.restore();
    }

    if (theme.lights) drawGarland(planeTailPoint, bannerCorners, getSagControlPoint, timestamp);
  }

  function drawGarland(planeTailPoint, bannerCorners, getSagControlPoint, timestamp) {
    drawingContext.save();
    bannerCorners.forEach((corner, cornerIndex) => {
      const sagControlPoint = getSagControlPoint(corner);
      for (let bulbIndex = 1; bulbIndex < 8; bulbIndex++) {
        const progress = bulbIndex / 8;
        const remaining = 1 - progress;
        const bulbX = remaining * remaining * planeTailPoint.x + 2 * remaining * progress * sagControlPoint.x + progress * progress * corner.x;
        const bulbY = remaining * remaining * planeTailPoint.y + 2 * remaining * progress * sagControlPoint.y + progress * progress * corner.y;
        const isLit = Math.floor(timestamp / 400 + bulbIndex + cornerIndex) % 3 !== 0;
        drawingContext.fillStyle = GARLAND_COLORS[(bulbIndex + cornerIndex) % GARLAND_COLORS.length];
        drawingContext.globalAlpha = isLit ? 1 : 0.3;
        drawingContext.shadowColor = drawingContext.fillStyle;
        drawingContext.shadowBlur = isLit ? 8 : 0;
        drawingContext.beginPath();
        drawingContext.arc(bulbX, bulbY + 1.5, 2.1, 0, Math.PI * 2);
        drawingContext.fill();
      }
    });
    drawingContext.restore();
  }

  function createSnowfall(viewportWidth, viewportHeight) {
    const snowflakeCount = Math.min(MAXIMUM_SNOWFLAKES, Math.round((viewportWidth * viewportHeight) / 12000));
    const snowflakes = Array.from({ length: snowflakeCount }, () => ({
      x: Math.random() * viewportWidth,
      y: Math.random() * viewportHeight,
      radius: Math.random() * 1.8 + 0.6,
      fallSpeed: Math.random() * 18 + 14,
      swayPhase: Math.random() * 6,
    }));
    return (elapsedSeconds, timestamp) => {
      drawingContext.fillStyle = 'rgba(255, 255, 255, .85)';
      for (const snowflake of snowflakes) {
        snowflake.y += snowflake.fallSpeed * elapsedSeconds;
        snowflake.x += Math.sin(timestamp / 900 + snowflake.swayPhase) * 0.25;
        if (snowflake.y > viewportHeight + 4) {
          snowflake.y = -4;
          snowflake.x = Math.random() * viewportWidth;
        }
        drawingContext.beginPath();
        drawingContext.arc(snowflake.x, snowflake.y, snowflake.radius, 0, Math.PI * 2);
        drawingContext.fill();
      }
    };
  }

  function createSmokeTrail() {
    let smokePuffs = [];
    return {
      reset() { smokePuffs = []; },
      draw(elapsedSeconds, emitPoint) {
        smokePuffs.push({ x: emitPoint.x, y: emitPoint.y, radius: 2.5, life: 1 });
        smokePuffs = smokePuffs.filter((smokePuff) => (smokePuff.life -= elapsedSeconds * 1.3) > 0);
        for (const smokePuff of smokePuffs) {
          smokePuff.radius += elapsedSeconds * 15;
          smokePuff.y += elapsedSeconds * 5;
          smokePuff.x -= elapsedSeconds * 12;
          drawingContext.fillStyle = `rgba(225, 220, 255, ${smokePuff.life * 0.22})`;
          drawingContext.beginPath();
          drawingContext.arc(smokePuff.x, smokePuff.y, smokePuff.radius, 0, Math.PI * 2);
          drawingContext.fill();
        }
      },
    };
  }

  function startFlight(flightOptions) {
    if (isFlightInProgress) return;
    isFlightInProgress = true;
    const theme = globalThis.findPlaneTheme(flightOptions.planeTheme);
    fillBanner(flightOptions, theme);
    dressPlane(theme);
    resizeCanvasToViewport();
    planeElement.hidden = false;
    bannerElement.hidden = false;

    const viewportWidth = innerWidth;
    const viewportHeight = innerHeight;
    const bannerWidth = bannerElement.offsetWidth;
    const bannerHeight = bannerElement.offsetHeight;

    if (prefersReducedMotion) {
      planeElement.hidden = true;
      bannerElement.style.transform = `translate(${(viewportWidth - bannerWidth) / 2}px, 40px)`;
      setTimeout(finishFlight, REDUCED_MOTION_DISPLAY_MILLISECONDS);
      return;
    }

    const [planeWidth, planeHeight] = theme.size;
    const themeScale = planeWidth / THEME_VIEWBOX_WIDTH;
    const tailOffset = { x: theme.tail[0] * themeScale - planeWidth / 2, y: theme.tail[1] * themeScale - planeHeight / 2 };
    const ropeLength = Math.abs(tailOffset.x) + (theme.ropeGap ?? DEFAULT_ROPE_GAP_PX);
    const drawSnowfall = theme.snow ? createSnowfall(viewportWidth, viewportHeight) : null;
    const smokeTrail = theme.smoke ? createSmokeTrail() : null;

    const totalPasses = flightOptions.reminderKind === REMINDER_KIND_AT_START ? 2 : 1;
    const distancePerPass = viewportWidth + FLIGHT_START_OFFSET_PX + ropeLength + bannerWidth + FLIGHT_EXIT_MARGIN_PX;
    const speedPxPerSecond = globalThis.getPlaneFlightSpeed(theme, viewportWidth, distancePerPass);
    let currentPassIndex = 0;
    const bannerPathShape = { wave: theme.wave, waveLen: Math.max(theme.waveLen || 0, BANNER_MINIMUM_WAVE_LENGTH_PX) };
    let getPointAtDistance = createFlightPath(theme, viewportHeight, currentPassIndex);
    let getBannerPointAtDistance = createFlightPath(bannerPathShape, viewportHeight, currentPassIndex);
    let passStartTimestamp = performance.now();
    let previousFrameTimestamp = passStartTimestamp;

    const renderFrame = (frameTimestamp) => {
      if (flightOptions.freezeAtSeconds != null) {
        frameTimestamp = passStartTimestamp + flightOptions.freezeAtSeconds * 1000;
      }
      const elapsedSeconds = clampValue((frameTimestamp - previousFrameTimestamp) / 1000, 0, 0.05);
      previousFrameTimestamp = frameTimestamp;
      const secondsSincePassStart = (frameTimestamp - passStartTimestamp) / 1000;
      const traveledDistance = secondsSincePassStart * speedPxPerSecond;

      if (traveledDistance >= distancePerPass) {
        currentPassIndex += 1;
        if (currentPassIndex >= totalPasses) {
          finishFlight();
          return;
        }
        getPointAtDistance = createFlightPath(theme, viewportHeight, currentPassIndex);
        getBannerPointAtDistance = createFlightPath(bannerPathShape, viewportHeight, currentPassIndex);
        passStartTimestamp = frameTimestamp;
        smokeTrail?.reset();
        requestAnimationFrame(renderFrame);
        return;
      }

      let planePosition = getPointAtDistance(traveledDistance);
      const wingWobbleRadians = (theme.wobble ?? 0.035) * Math.sin(secondsSincePassStart * 2.6);
      let planeAngleRadians = getHeadingAngle(getPointAtDistance, traveledDistance) * (theme.rotate ?? 1) + wingWobbleRadians;
      if (theme.bob) planePosition.y += theme.bob * Math.sin(secondsSincePassStart * 3.4);
      if (theme.pixel) {
        planePosition = { x: snapToPixelGrid(planePosition.x), y: snapToPixelGrid(planePosition.y) };
        planeAngleRadians = 0;
      }
      planeElement.style.transform =
        `translate(${planePosition.x - planeWidth / 2}px, ${planePosition.y - planeHeight / 2}px) ` +
        `rotate(${planeAngleRadians}rad)`;

      const bannerTraveledDistance = Math.max(0, traveledDistance - ropeLength);
      const bannerAnchorPoint = getBannerPointAtDistance(bannerTraveledDistance);
      bannerAnchorPoint.y += BANNER_DROP_BELOW_PATH_PX;
      // Only a slight tilt along the path: no sway and no skew, which distort the text.
      let bannerTiltRadians = clampValue(getHeadingAngle(getBannerPointAtDistance, bannerTraveledDistance) * 0.5, -0.05, 0.05);
      if (theme.pixel) {
        bannerAnchorPoint.x = snapToPixelGrid(bannerAnchorPoint.x);
        bannerAnchorPoint.y = snapToPixelGrid(bannerAnchorPoint.y);
        bannerTiltRadians = 0;
      }
      bannerElement.style.transform =
        `translate(${bannerAnchorPoint.x - bannerWidth}px, ${bannerAnchorPoint.y - bannerHeight / 2}px) ` +
        `rotate(${bannerTiltRadians}rad)`;

      const rotatedTailOffset = rotatePoint(tailOffset.x, tailOffset.y, planeAngleRadians);
      const planeTailPoint = { x: planePosition.x + rotatedTailOffset.x, y: planePosition.y + rotatedTailOffset.y };

      drawingContext.clearRect(0, 0, viewportWidth, viewportHeight);
      drawSnowfall?.(elapsedSeconds, frameTimestamp);
      if (smokeTrail) {
        const nozzleOffset = rotatePoint(-6 * themeScale, 0, planeAngleRadians);
        smokeTrail.draw(elapsedSeconds, { x: planeTailPoint.x + nozzleOffset.x, y: planeTailPoint.y + nozzleOffset.y });
      }
      drawRopes(theme, planeTailPoint, bannerAnchorPoint, bannerTiltRadians, bannerHeight, frameTimestamp);

      if (flightOptions.freezeAtSeconds == null) requestAnimationFrame(renderFrame);
    };
    requestAnimationFrame(renderFrame);
  }

  function finishFlight() {
    isFlightInProgress = false;
    planeElement.hidden = true;
    bannerElement.hidden = true;
    planeElement.replaceChildren();
    drawingContext.clearRect(0, 0, ropeCanvas.width, ropeCanvas.height);
    notifyParentWindow('flight-finished');
  }

  window.addEventListener('message', (messageEvent) => {
    const flightRequest = messageEvent.data;
    const isFlightRequestFromParent =
      messageEvent.source === window.parent
      && flightRequest?.source === MESSAGE_SOURCE
      && flightRequest.type === 'start-flight';
    if (!isFlightRequestFromParent) return;

    startFlight({
      reminderKind: flightRequest.reminderKind === REMINDER_KIND_AT_START ? REMINDER_KIND_AT_START : REMINDER_KIND_BEFORE_START,
      meetingTitle: String(flightRequest.meetingTitle || '').slice(0, MAXIMUM_TITLE_LENGTH),
      meetingTime: String(flightRequest.meetingTime || '').slice(0, MAXIMUM_TIME_LENGTH),
      bannerLabel: String(flightRequest.bannerLabel || '').slice(0, MAXIMUM_BANNER_LABEL_LENGTH),
      planeTheme: String(flightRequest.planeTheme || ''),
    });
  });

  function startDemoMode() {
    const queryParameters = new URLSearchParams(location.search);
    const requestedLanguage = (queryParameters.get('lang') || navigator.language || '').toLowerCase();
    const demoLanguage = requestedLanguage.startsWith('ru') ? 'ru' : requestedLanguage.startsWith('zh') ? 'zh' : 'en';
    const demoText = DEMO_TEXT_BY_LANGUAGE[demoLanguage];
    const reminderKind =
      queryParameters.get('kind') === REMINDER_KIND_AT_START ? REMINDER_KIND_AT_START : REMINDER_KIND_BEFORE_START;
    const planeTheme = queryParameters.get('theme') || '';
    const demoFlightOptions = {
      reminderKind,
      meetingTitle: queryParameters.get('title') || demoText.meetingTitle,
      meetingTime: queryParameters.get('time') || '14:30',
      bannerLabel: demoText[reminderKind],
      planeTheme,
      freezeAtSeconds: queryParameters.has('freezeAt') ? Number(queryParameters.get('freezeAt')) : null,
    };

    document.body.classList.add('is-demo-mode');
    document.body.style.background = globalThis.findPlaneTheme(planeTheme).sky;
    document.getElementById('demo-mode-hint').hidden = false;
    document.addEventListener('click', () => startFlight(demoFlightOptions));
    startFlight(demoFlightOptions);
  }

  if (isEmbeddedInFrame) {
    notifyParentWindow('animation-ready');
  } else {
    startDemoMode();
  }
})();
