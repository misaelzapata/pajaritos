"""Actual parent and visible placement of the camera care controls."""
from playwright.sync_api import expect

CARE_BUTTONS = ("phoneHide", "phoneDelete", "phoneGuard", "phoneUpdate", "phoneForget")


def care_state(page):
    """Visibility must include the viewport: a displayed panel far below the fold is not revealed."""
    return page.evaluate("""() => {
      const panel=document.getElementById('phoneCare'),trigger=document.getElementById('phoneAdvanced');
      const rect=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,
        bottom:r.bottom,insideViewport:r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1};};
      return{camera:selectedCamera,tab:selectedTab,expanded:trigger.getAttribute('aria-expanded'),hidden:panel.hidden,
        focused:document.activeElement?.id,panel:rect(panel),trigger:rect(trigger),scrollY,
        parent:panel.parentElement.id,afterHeading:panel.previousElementSibling?.classList.contains('visit-list-head'),
        grid:rect(document.getElementById('visits')),beforeGrid:!!(panel.compareDocumentPosition(document.getElementById('visits'))&Node.DOCUMENT_POSITION_FOLLOWING),
        buttons:[...panel.querySelectorAll('button')].map(element=>({id:element.id,disabled:element.disabled,handler:typeof element.onclick}))};
    }""")


def assert_open(page):
    panel = page.locator("#phoneCare")
    expect(panel).to_be_visible()
    expect(panel).to_have_attribute("role", "region")
    expect(panel).to_have_attribute("aria-labelledby", "phoneAdvanced")
    expect(page.locator("#phoneAdvanced")).to_have_attribute("aria-expanded", "true")
    page.wait_for_function("""() => {const r=document.getElementById('phoneCare').getBoundingClientRect();
      return r.width>0&&r.height>0&&r.top>=-1&&r.bottom<=innerHeight+1;}""", timeout=1500)
    for identity in CARE_BUTTONS:
        expect(page.locator("#" + identity)).to_be_enabled()
    state = care_state(page)
    assert state["panel"]["insideViewport"], state
    assert state["parent"] == "visitsBlock" and state["afterHeading"] and state["beforeGrid"], state
    assert state["panel"]["bottom"] <= state["grid"]["y"] + 1, state
    assert tuple(button["id"] for button in state["buttons"]) == CARE_BUTTONS, state
    assert all(button["handler"] == "function" and not button["disabled"] for button in state["buttons"]), state
    return state


