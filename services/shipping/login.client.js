const message = document.getElementById('message');
const key = location.hash.slice(1);
if (key) {
  history.replaceState(null, '', location.pathname);
  try {
    message.textContent = 'Checking your invitation…';
    const response = await fetch('/shipping/api/session', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({key})
    });
    if (!response.ok) throw new Error(response.status === 403 ? 'This invitation is invalid or revoked. Ask the shipping desk owner for a new link.' : 'Sign-in is unavailable. Reopen your invitation to try again.');
    location.replace('/shipping/');
  } catch (error) { message.textContent = error.message; }
} else if (location.pathname.endsWith('/login')) {
  document.getElementById('open').hidden = false;
}
