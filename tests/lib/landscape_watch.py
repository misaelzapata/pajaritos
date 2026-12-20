"""Watch must use the visible tablet window after rotation or browser toolbar changes."""


def check_landscape_watch(page):
    """Measure CSS pixels on the real public entry or its self-contained offline preview."""
    sizes = page.evaluate("""async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const view = box('#camera-view'), controls = box('.watch-controls'), ridge = box('.entry-landscape');
      const actions = [...document.querySelectorAll('nav.tabs button, .watch-controls button')].filter(
        item => item.getBoundingClientRect().height > 0);
      const tabs = actions.filter(item => item.closest('nav.tabs'));
      const doc = document.documentElement;
      return {screen: [innerWidth, innerHeight], scroll: [doc.scrollWidth, doc.scrollHeight],
        camera: [view.width, view.height], panel: [controls.width, controls.height],
        offset: view.top - controls.top, gap: controls.left - view.right, space: innerHeight - ridge.bottom,
        navigation: box('nav.tabs').right - tabs.at(-1).getBoundingClientRect().right,
        banner: box('#install-hint').height,
        clipped: actions.filter(item => {
          const r = item.getBoundingClientRect();
          return r.top < -1 || r.bottom > innerHeight + 1 || r.width < 43.9 || r.height < 43.9 ||
            item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1;
        }).map(item => item.id)};
    }""")
    width, height = sizes["screen"]
    assert sizes["scroll"][0] <= width + 1 and sizes["scroll"][1] <= height + 1, sizes
    assert not sizes["clipped"] and abs(sizes["offset"]) < 1, sizes
    assert sizes["camera"][0] > 0.59 * width and sizes["camera"][1] + sizes["banner"] > 0.59 * height, sizes
    assert abs(sizes["camera"][1] - sizes["panel"][1]) < 1 and sizes["gap"] >= 12, sizes
    assert 0 <= sizes["space"] <= 40 and 0 <= sizes["navigation"] <= 16, sizes
    return sizes
