(function () {
  var root = document.documentElement;
  var dark = false;
  var stored = null;
  try {
    stored = window.localStorage.getItem('dk-theme');
  } catch (e) {
    stored = null;
  }
  if (stored === 'true') {
    dark = true;
  } else if (stored === 'false') {
    dark = false;
  } else if (typeof window.matchMedia === 'function') {
    dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  var mode = dark ? 'dark' : 'light';
  var surfaceColor = dark ? '#181C20' : '#F7F9FC';
  root.dataset.themeMode = mode;
  root.style.colorScheme = mode;
  try {
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      if (i === 0) {
        metas[i].removeAttribute('media');
        metas[i].setAttribute('content', surfaceColor);
      } else if (metas[i].parentNode) {
        metas[i].parentNode.removeChild(metas[i]);
      }
    }
  } catch (e) {
    // Ignore DOM errors in non-browser environments.
  }
})();
