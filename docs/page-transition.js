/* Shared page-shift: same-origin .html links go through the wipe curtain */
(function () {
  // Entering page: the curtain starts covered. Lift it on the next frames —
  // never wait for window.load, because a slow video or font would leave the
  // whole page black until it finishes downloading.
  // If the wipe carries the intro video (home), hold the curtain for ~2.8s so
  // the clip plays as the opening animation, like the studio landing page.
  function lift() {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        document.body.classList.remove('is-entering');
      });
    });
  }

  var introVideo = document.querySelector('.wipe.has-intro-video .wipe-video');
  if (introVideo) {
    if (introVideo.paused) {
      try {
        var played = introVideo.play();
        if (played && played.catch) played.catch(function () {});
      } catch (error) { /* autoplay blocked — the timer still lifts the curtain */ }
    }
    window.setTimeout(lift, 2800);
    window.setTimeout(function () {
      if (!document.body.classList.contains('is-entering')) {
        try { introVideo.pause(); } catch (error) {}
      }
    }, 3900);
  } else {
    lift();
    // Safety net for throttled / background tabs.
    window.setTimeout(function () {
      document.body.classList.remove('is-entering');
    }, 500);
  }

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    var url;
    try {
      url = new URL(a.getAttribute('href'), location.href);
    } catch (error) {
      return;
    }
    if (url.origin !== location.origin) return;
    if (!/\.html?$/i.test(url.pathname) || url.pathname === location.pathname) return;
    e.preventDefault();
    if (document.body.classList.contains('is-leaving')) return;
    document.body.classList.add('is-leaving');
    setTimeout(function () {
      location.href = a.href;
    }, 850);
  });
})();
