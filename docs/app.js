(function () {
  'use strict';

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- mobile menu ---------- */
  var burger = document.querySelector('.hamburger');
  var menu = document.getElementById('menu-panel');

  function setMenu(open) {
    if (!burger || !menu) return;
    menu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  if (burger && menu) {
    burger.addEventListener('click', function (event) {
      event.stopPropagation();
      setMenu(!menu.classList.contains('open'));
    });
    menu.addEventListener('click', function (event) {
      if (event.target.closest('a')) setMenu(false);
    });
    document.addEventListener('click', function (event) {
      if (!event.target.closest('#menu-panel') && !event.target.closest('.hamburger')) setMenu(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setMenu(false);
    });
  }

  /* ---------- copy buttons ---------- */
  function legacyCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (error) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        if (legacyCopy(text)) return;
        throw new Error('Copy failed');
      });
    }
    return new Promise(function (resolve, reject) {
      if (legacyCopy(text)) resolve();
      else reject(new Error('Copy failed'));
    });
  }

  function sourceText(button) {
    if (button.dataset.copy) return button.dataset.copy;
    var block = button.closest('.code-card, .terminal');
    var pre = block && block.querySelector('pre');
    if (!pre) return '';
    return pre.innerText.replace(/\n+$/, '');
  }

  document.querySelectorAll('.copy-btn').forEach(function (button) {
    var timer = null;
    var label = button.textContent;
    button.addEventListener('click', function () {
      var text = sourceText(button);
      if (!text) return;
      copyText(text).then(
        function () {
          button.textContent = 'Copied';
          button.classList.add('copied');
        },
        function () {
          button.textContent = 'Failed';
        },
      ).then(function () {
        window.clearTimeout(timer);
        timer = window.setTimeout(function () {
          button.textContent = label;
          button.classList.remove('copied');
        }, 1600);
      });
    });
  });

  /* ---------- docs: inner scroller, section nav, reveal ---------- */
  var scroller = document.getElementById('docs-scroll');
  var navLinks = Array.prototype.slice.call(document.querySelectorAll('.docs-nav a[href^="#"]'));
  var sections = navLinks
    .map(function (link) { return document.getElementById(link.getAttribute('href').slice(1)); })
    .filter(Boolean);

  function setActive(id) {
    navLinks.forEach(function (link) {
      var active = link.getAttribute('href') === '#' + id;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }

  function scrollToSection(target, smooth) {
    if (!scroller || !target) return;
    var top = target.offsetTop - 8;
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
    } else {
      scroller.scrollTop = Math.max(0, top);
    }
  }

  if (scroller && sections.length > 0) {
    navLinks.forEach(function (link) {
      link.addEventListener('click', function (event) {
        var id = link.getAttribute('href').slice(1);
        var target = document.getElementById(id);
        if (!target) return;
        event.preventDefault();
        setActive(id);
        scrollToSection(target, true);
        if (history.replaceState) {
          try { history.replaceState(null, '', '#' + id); } catch (error) {}
        }
      });
    });

    if ('IntersectionObserver' in window) {
      var visible = new Map();
      var sectionObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
        });
        var best = null;
        var bestRatio = 0;
        visible.forEach(function (ratio, id) {
          if (ratio > bestRatio) {
            best = id;
            bestRatio = ratio;
          }
        });
        if (best) setActive(best);
      }, { root: scroller, rootMargin: '-4% 0px -62% 0px', threshold: [0, 0.1, 0.35, 0.7] });
      sections.forEach(function (section) { sectionObserver.observe(section); });
    }

    // Deep link (docs.html#cli) → scroll the inner panel, not the page.
    var initial = location.hash && document.getElementById(location.hash.slice(1));
    if (initial && scroller.contains(initial)) {
      window.setTimeout(function () { scrollToSection(initial, false); setActive(initial.id); }, 60);
    }
  }

  var revealItems = Array.prototype.slice.call(document.querySelectorAll('[data-reveal]'));
  if (!reduceMotion && 'IntersectionObserver' in window && revealItems.length > 0) {
    document.body.classList.add('will-reveal');
    var revealObserver = new IntersectionObserver(function (entries, observer) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      });
    }, { root: scroller || null, rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
    revealItems.forEach(function (item) { revealObserver.observe(item); });
    // Make sure content is never left hidden if something goes wrong.
    window.setTimeout(function () {
      revealItems.forEach(function (item) { item.classList.add('in'); });
    }, 2500);
  }
})();
