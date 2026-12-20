"""The viewer's «Especie» and «Cámara» menus, used as a person does: the button opens the menu (on a phone the «Filtros»
sheet), and a tap on an entry chooses it and closes the menu.

    entries(page, kind)            the menu's entries but «Todas»: [(value, words)], the most visits first
    open_menu(page, kind)          opens the menu as its button does: False when the screen offers none
    choose(page, kind, value="")   opens the menu and taps the entry ("" is «Todas»)
kind is "species" or "camera". The entries are drawn while the menu is closed, so entries() reads them without
opening it.
"""
OPEN = """kind => {
  const shown = b => b.getClientRects().length > 0;
  const button = [...document.querySelectorAll('.filter-buttons button')].filter(shown)
    .find(b => b.dataset.focus.endsWith('|' + kind) || b.dataset.focus.endsWith('|filters'));
  if (button) button.click();
  return !!button; }"""
MENU = "#filterMenu"


def entries(page, kind):
    return page.evaluate("""list => [...document.querySelectorAll(list + ' .filter-option')]
      .map(b => [b.dataset.focus.slice(b.dataset.focus.indexOf('|') + 1), b.querySelector('span').textContent])
      .filter(([value]) => value)""", f"#{kind}Filter")


def open_menu(page, kind):
    if not page.evaluate(OPEN, kind):
        return False
    page.wait_for_selector(MENU, state="visible")
    return True


def choose(page, kind, value=""):
    if not open_menu(page, kind):
        raise LookupError(f"no {kind} menu on this screen")
    page.locator(f'#{kind}Filter .filter-option[data-focus="{kind}|{value}"]').click()
    page.wait_for_selector(MENU, state="hidden")
