const demos = {
  cristian: {
    name: 'Cristián Núñez', monogram: 'CN', kicker: 'FOUNDER · VERIDICAL MIND', title: "Explore Cristián's perspective",
    bio: "A founder's perspective on the product, its patent, Favorite Music Therapy, and the experiences that shaped its purpose.",
    welcome: 'Ask about Veridical Mind, the patent, Favorite Music Therapy, or the experiences behind its purpose. Approved sources for this experience are still being prepared, so answers may be limited or refused. References appear when available.',
    prompts: ['What is Veridical Mind?', 'How did FMT begin in Iquique?', 'What does the patent describe?'],
  },
  music_producer: {
    name: 'Music producer', monogram: 'MP', kicker: 'PRODUCER · MUSIC & TEACHING', title: "Explore the producer's perspective",
    bio: 'A separate experience for production methods, software expertise, practical examples, and a personal approach to teaching.',
    welcome: 'Ask about music production, methodology, software, or teaching. This experience draws only on the producer’s approved material. That material is still being prepared, so answers may be limited.',
    prompts: ['What is your production process?', 'Which DAWs do you use?', 'How do you teach arrangement?'],
  },
};
const $ = (id) => document.getElementById(id);
const access = $('access'); const experience = $('experience'); const messages = $('messages');
let activeDemo = 'cristian'; let loading = false; let toastTimer;
function toast(message) { const el = $('toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200); }
function escapeHtml(value) { const el = document.createElement('span'); el.textContent = String(value ?? ''); return el.innerHTML; }
function addMessage(role, text, sources = [], insufficient = false) {
  const wrap = document.createElement('div');
  if (role === 'user') { wrap.className = 'message user'; wrap.textContent = text; }
  else {
    wrap.className = 'answer-wrap';
    const label = document.createElement('div'); label.className = 'answer-label'; label.textContent = 'GROUNDED KNOWLEDGE · TEXT RESPONSE'; wrap.append(label);
    const body = document.createElement('div'); body.className = 'message'; body.textContent = text; wrap.append(body);
    if (insufficient) { const note = document.createElement('div'); note.className = 'insufficient-note'; note.textContent = 'INSUFFICIENT EVIDENCE · This answer is limited to the available sources.'; wrap.append(note); }
    if (sources.length) {
      const details = document.createElement('details'); details.className = 'evidence';
      const summary = document.createElement('summary'); summary.textContent = `View sources (${sources.length})`; details.append(summary);
      const list = document.createElement('div'); list.className = 'source-list';
      for (const source of sources) { const row = document.createElement('div'); row.className = 'source-item'; const labelText = [source.title, source.section].filter(Boolean).join(' · ') || source.source; row.textContent = labelText; list.append(row); }
      details.append(list); wrap.append(details);
    }
  }
  messages.append(wrap); messages.scrollTop = messages.scrollHeight;
}
function showWelcome() { messages.replaceChildren(); const n = document.createElement('div'); n.className = 'welcome-note'; n.textContent = demos[activeDemo].welcome; messages.append(n); }
function renderDemo(id) {
  activeDemo = id; const data = demos[id];
  document.querySelectorAll('.persona-tab').forEach((tab) => { const selected = tab.dataset.demo === id; tab.classList.toggle('selected', selected); tab.setAttribute('aria-pressed', String(selected)); });
  $('monogram').textContent = data.monogram; $('persona-kicker').textContent = data.kicker; $('persona-name').textContent = data.name; $('persona-bio').textContent = data.bio; $('conversation-title').textContent = data.title;
  const suggestions = $('suggestions'); suggestions.replaceChildren();
  data.prompts.forEach((prompt) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'suggestion'; button.textContent = prompt; button.addEventListener('click', () => { $('question').value = prompt; updateCount(); $('question').focus(); }); suggestions.append(button); });
  $('question').value = ''; updateCount(); showWelcome();
}
function updateCount() { const n = $('question').value.length; $('char-count').textContent = `${n.toLocaleString()} / 4,000`; $('question').style.height = 'auto'; $('question').style.height = `${Math.min(110, Math.max(43, $('question').scrollHeight))}px`; }
async function post(url, body) { const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' }); let data; try { data = await response.json(); } catch { throw new Error('The server returned an unexpected response.'); } if (!response.ok) throw Object.assign(new Error(data.error?.message || 'Request failed.'), { code: data.error?.code, status: response.status }); return data; }
function enterSession() { access.hidden = true; experience.hidden = false; $('signout').hidden = false; renderDemo(activeDemo); }
$('access-form').addEventListener('submit', async (event) => { event.preventDefault(); $('access-error').textContent = ''; const button = event.submitter; button.disabled = true; button.textContent = 'Checking…'; try { await post('/api/session', { accessCode: $('access-code').value }); enterSession(); } catch (e) { $('access-error').textContent = e.message; } finally { button.disabled = false; button.innerHTML = 'Enter preview <span aria-hidden="true">↗</span>'; } });
document.querySelectorAll('.persona-tab').forEach((tab) => tab.addEventListener('click', () => renderDemo(tab.dataset.demo)));
$('question').addEventListener('input', updateCount);
$('question-form').addEventListener('submit', async (event) => {
  event.preventDefault(); if (loading) return; const question = $('question').value.trim(); if (!question) return;
  loading = true; const button = document.querySelector('.send-button'); button.disabled = true; addMessage('user', question); $('question').value = ''; updateCount();
  const pending = document.createElement('div'); pending.className = 'message answer-wrap'; pending.textContent = 'Finding relevant sources…'; pending.id = 'pending'; messages.append(pending); messages.scrollTop = messages.scrollHeight;
  try { const result = await post('/api/query', { demoId: activeDemo, question }); pending.remove(); addMessage('assistant', result.answer, result.sources, result.status === 'insufficient'); }
  catch (e) { pending.remove(); addMessage('assistant', e.message); if (e.status === 401) { experience.hidden = true; access.hidden = false; $('signout').hidden = true; $('access-error').textContent = 'Your session ended. Enter the access code again.'; } }
  finally { loading = false; button.disabled = false; $('question').focus(); }
});
$('clear-chat').addEventListener('click', showWelcome);
$('signout').addEventListener('click', async () => { try { await fetch('/api/session/end', { method: 'POST', credentials: 'same-origin' }); } finally { experience.hidden = true; access.hidden = false; $('signout').hidden = true; $('access-code').value = ''; $('access-error').textContent = ''; toast('Session ended.'); } });
document.querySelectorAll('.persona-tab').forEach((tab) => tab.addEventListener('keydown', (event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const next = [...document.querySelectorAll('.persona-tab')].find((item) => item !== tab); next.focus(); next.click(); } }));
