// A short haptic pulse, or a quiet synthesized tick on devices without vibration.
export function createQrFeedback() {
  let context = null;
  let played = false;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (Context) {
      context = new Context();
      context.resume().catch(() => {});
    }
  } catch (error) {}
  return {
    found() {
      try {
        if (navigator.vibrate?.(35)) return;
      } catch (error) {}
      if (!context || context.state !== "running") return;
      try {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.035, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.055);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.06);
        played = true;
        // Let the tick finish before a join link navigates away from this page.
        return new Promise((resolve) => setTimeout(resolve, 70));
      } catch (error) {}
    },
    close() {
      if (!context) return;
      const audio = context;
      context = null;
      if (played) setTimeout(() => audio.close().catch(() => {}), 80);
      else audio.close().catch(() => {});
    },
  };
}
