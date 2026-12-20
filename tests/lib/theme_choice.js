// Chooses a theme in the app's own setting, the way a person does: the control gets the value and says so.
// Answers whether the page has the control at all.
([control, value]) => {
  const setting = document.querySelector(control);
  if (!setting) return false;
  if (setting.value !== value) {
    setting.value = value;
    setting.dispatchEvent(new Event('input', {bubbles: true}));
  }
  return true;
}
