(function () {
  try {
    var pref = localStorage.getItem('attendance_theme_preference');
    var dark =
      pref === 'dark' ||
      (pref !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.style.backgroundColor = dark ? '#131314' : '#f8fafd';
    var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
    var isOverride = pref === 'light' || pref === 'dark';
    for (var i = 0; i < themeMetas.length; i++) {
      var meta = themeMetas[i];
      var media = meta.getAttribute('media') || '';
      if (!isOverride && media.indexOf('dark') !== -1) {
        meta.setAttribute('content', '#131314');
      } else if (!isOverride && media.indexOf('light') !== -1) {
        meta.setAttribute('content', '#f8fafd');
      } else {
        meta.setAttribute('content', dark ? '#131314' : '#f8fafd');
      }
    }
    var schemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (schemeMeta) schemeMeta.setAttribute('content', dark ? 'dark' : 'light');
  } catch (_) {}
})();

