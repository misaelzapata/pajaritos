// What Multivista on the public site says before it reaches the computer, or once it cannot: signing in, no access,
// or no answer (`message`, in the viewer's words). While a notice shows, the viewer's own parts are hidden.
export function showRemoteNotice(message, retry) {
  let notice = document.getElementById("remoteNotice");
  if (!notice) {
    notice = document.createElement("p");
    notice.id = "remoteNotice";
    notice.className = "notice remote-notice";
    notice.setAttribute("role", "status");
    document.querySelector("main").prepend(notice);
  }
  notice.hidden = false;
  notice.textContent = message;
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = window.text("session.reconnect");
    button.onclick = retry;
    notice.append(" ", button);
  }
  document.body.classList.add("remote-blocked");
}
export function hideRemoteNotice() {
  const notice = document.getElementById("remoteNotice");
  if (notice) notice.hidden = true;
  document.body.classList.remove("remote-blocked");
}
