/* ============================================================
   AIEPU CHAT — script.js
   Features: lockscreen, sidebar, chat history, Groq API,
             context memory, file upload, voice chat,
             particles, RGB effects, sound FX
   ============================================================ */

'use strict';

// ─── CONFIG ───────────────────────────────────────────────
const PASSWORD       = 'AIEPUNISBA25';
const GROQ_API_URL   = 'https://api.groq.com/openai/v1/chat/completions';
let   GROQ_API_KEY   = localStorage.getItem('groq_api_key') || '';
let   currentModel   = 'llama-3.3-70b-versatile';

const SYSTEM_PROMPT = `You are AIEPU, an intelligent AI assistant created for NISBA. 
Answer every question clearly, directly, and relevantly in the user's language. 
If they write in Indonesian (Bahasa Indonesia), reply in Indonesian.
Never use generic filler phrases or template answers.
Be like a knowledgeable friend — warm, precise, and helpful.
When referencing previous messages, do so naturally.`;

// ─── STATE ────────────────────────────────────────────────
let conversations    = JSON.parse(localStorage.getItem('aiepu_convos') || '[]');
let currentConvoId   = null;
let isLoading        = false;
let sidebarOpen      = false;
let pendingMedia     = []; // [{type, dataUrl, name, mimeType}]
let mediaRecorder    = null;
let isRecording      = false;
let recognition      = null;

// ─── DOM HELPERS ──────────────────────────────────────────
const $  = id => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

// ─── INIT ─────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  // Particles on lockscreen
  initParticles('lock-particles');

  // Enter key on lock
  $('lock-password').addEventListener('keydown', e => { if (e.key === 'Enter') checkPassword(); });

  // Textarea auto-resize + enter
  $('user-input').addEventListener('input', autoResize);
  $('user-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  // Update API banner visibility
  updateApiBanner();

  // Render sidebar history
  renderHistory();

  // Particles on main app
  initParticles('bg-particles');
});

// ─── LOCKSCREEN ───────────────────────────────────────────
function checkPassword() {
  const val = $('lock-password').value;
  const err = $('lock-error');
  if (val === PASSWORD) {
    playClick();
    $('lockscreen').style.transition = 'opacity 0.5s';
    $('lockscreen').style.opacity = '0';
    setTimeout(() => {
      $('lockscreen').classList.add('hidden');
      $('app').classList.remove('hidden');
      initParticles('bg-particles');
    }, 500);
    err.textContent = '';
  } else {
    err.textContent = '✗ Password salah. Coba lagi.';
    $('lock-password').value = '';
    const c = $('lock-password');
    c.style.animation = 'none';
    c.offsetHeight; // reflow
    c.style.borderColor = 'var(--pink)';
    c.style.boxShadow = '0 0 12px rgba(255,0,128,0.3)';
    setTimeout(() => { c.style.borderColor = ''; c.style.boxShadow = ''; }, 1000);
  }
}

function lockApp() {
  $('app').classList.add('hidden');
  $('lockscreen').style.opacity = '1';
  $('lockscreen').classList.remove('hidden');
  $('lock-password').value = '';
  $('lock-error').textContent = '';
  closeSidebar();
  initParticles('lock-particles');
}

// ─── SIDEBAR ──────────────────────────────────────────────
function toggleSidebar() {
  sidebarOpen ? closeSidebar() : openSidebar();
}

function openSidebar() {
  sidebarOpen = true;
  $('sidebar').classList.add('open');
  $('sidebar-overlay').classList.add('active');
  $('hamburger').classList.add('active');
  playClick();
}

function closeSidebar() {
  sidebarOpen = false;
  $('sidebar').classList.remove('open');
  $('sidebar-overlay').classList.remove('active');
  $('hamburger').classList.remove('active');
}

// ─── CONVERSATIONS ────────────────────────────────────────
function newConversation() {
  playClick();
  currentConvoId = null;
  pendingMedia = [];

  // Clear UI
  $('messages').innerHTML = '';
  $('messages').classList.add('hidden');
  $('welcome-screen').classList.remove('hidden');
  $('media-preview').classList.add('hidden');
  $('media-preview').innerHTML = '';

  // Deselect history
  document.querySelectorAll('.history-item').forEach(i => i.classList.remove('active'));

  closeSidebar();
  $('user-input').focus();
}

function openConversation(id) {
  playClick();
  const convo = conversations.find(c => c.id === id);
  if (!convo) return;

  currentConvoId = id;
  pendingMedia = [];

  // Show messages
  $('welcome-screen').classList.add('hidden');
  $('messages').classList.remove('hidden');
  $('messages').innerHTML = '';

  convo.messages.forEach(m => {
    if (m.role === 'user' || m.role === 'assistant') {
      renderMessage(m.role === 'user' ? 'user' : 'ai', m.displayContent || m.content, m.media);
    }
  });

  // Highlight history item
  document.querySelectorAll('.history-item').forEach(i => i.classList.remove('active'));
  const item = document.querySelector(`.history-item[data-id="${id}"]`);
  if (item) item.classList.add('active');

  scrollBottom();
  closeSidebar();
}

function deleteConversation(id, e) {
  e.stopPropagation();
  conversations = conversations.filter(c => c.id !== id);
  saveConversations();
  renderHistory();
  if (currentConvoId === id) newConversation();
}

function getOrCreateConvo() {
  if (currentConvoId) {
    return conversations.find(c => c.id === currentConvoId);
  }
  const convo = {
    id: Date.now().toString(),
    title: 'Percakapan Baru',
    messages: [],
    createdAt: new Date().toISOString()
  };
  conversations.unshift(convo);
  currentConvoId = convo.id;
  saveConversations();
  renderHistory();
  return convo;
}

function saveConversations() {
  // Keep last 50 conversations, trim messages to save space
  const trimmed = conversations.slice(0, 50).map(c => ({
    ...c,
    messages: c.messages.slice(-40)
  }));
  try {
    localStorage.setItem('aiepu_convos', JSON.stringify(trimmed));
  } catch(e) {
    // Storage full — trim more aggressively
    const mini = trimmed.slice(0, 20).map(c => ({ ...c, messages: c.messages.slice(-10) }));
    localStorage.setItem('aiepu_convos', JSON.stringify(mini));
  }
}

function renderHistory() {
  const container = $('chat-history');
  if (!conversations.length) {
    container.innerHTML = '<div class="empty-history">Belum ada percakapan</div>';
    return;
  }
  container.innerHTML = '';
  conversations.forEach(c => {
    const item = el('div', 'history-item');
    item.dataset.id = c.id;
    if (c.id === currentConvoId) item.classList.add('active');
    item.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
      <span class="history-text">${escapeHtml(c.title)}</span>
      <button class="history-del" title="Hapus">✕</button>`;
    item.addEventListener('click', () => openConversation(c.id));
    item.querySelector('.history-del').addEventListener('click', e => deleteConversation(c.id, e));
    container.appendChild(item);
  });
}

function updateTitle(convo, text) {
  if (convo.title === 'Percakapan Baru' && text.length > 3) {
    convo.title = text.slice(0, 36) + (text.length > 36 ? '…' : '');
    renderHistory();
  }
}

function clearCurrentChat() {
  if (!currentConvoId) return;
  if (!confirm('Hapus semua pesan di percakapan ini?')) return;
  const convo = conversations.find(c => c.id === currentConvoId);
  if (convo) { convo.messages = []; saveConversations(); }
  $('messages').innerHTML = '';
}

// ─── API ──────────────────────────────────────────────────
function saveApiKey() {
  const val = $('api-key-input').value.trim();
  if (!val.startsWith('gsk_') && !val.startsWith('groq_')) {
    alert('API Key Groq harus dimulai dengan "gsk_". Cek di console.groq.com');
    return;
  }
  GROQ_API_KEY = val;
  localStorage.setItem('groq_api_key', val);
  updateApiBanner();
}

function updateApiBanner() {
  if (GROQ_API_KEY) {
    $('api-banner').style.display = 'none';
  }
}

function changeModel(val) {
  currentModel = val;
  $('model-badge').textContent = `Groq · ${val.split('-').slice(0,2).join(' ')}`;
}

// ─── SEND MESSAGE ─────────────────────────────────────────
async function sendMessage(overrideText) {
  if (isLoading) return;

  const text = (overrideText || $('user-input').value).trim();
  if (!text && pendingMedia.length === 0) return;

  if (!GROQ_API_KEY) {
    $('api-banner').style.display = 'flex';
    $('api-key-input').focus();
    return;
  }

  // Hide welcome, show messages
  $('welcome-screen').classList.add('hidden');
  $('messages').classList.remove('hidden');

  const convo = getOrCreateConvo();
  const mediaCopy = [...pendingMedia];

  // Render user bubble
  const displayText = text || (mediaCopy.length ? `[${mediaCopy.map(m => m.name).join(', ')}]` : '');
  renderMessage('user', displayText, mediaCopy);

  // Build API message content
  let userContent = text || 'Analisis file yang saya kirim.';

  // Store message
  convo.messages.push({
    role: 'user',
    content: userContent,
    displayContent: displayText,
    media: mediaCopy.map(m => ({ type: m.type, name: m.name }))
  });

  updateTitle(convo, text || 'Media upload');
  saveConversations();

  // Reset UI
  $('user-input').value = '';
  $('user-input').style.height = 'auto';
  pendingMedia = [];
  $('media-preview').classList.add('hidden');
  $('media-preview').innerHTML = '';

  isLoading = true;
  $('send-btn').disabled = true;
  playClick();

  // Show typing
  const typingId = showTyping();

  try {
    // Build messages for API (last 20 for context)
    const apiMessages = convo.messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .slice(-20)
      .map(m => ({ role: m.role, content: m.content }));

    const res = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: currentModel,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...apiMessages
        ],
        max_tokens: 2048,
        temperature: 0.7,
        stream: false
      })
    });

    removeTyping(typingId);

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      let msg = `❌ Error ${res.status}: ${err.error?.message || 'Gagal mendapat respons.'}`;
      if (res.status === 401) msg = '❌ API Key tidak valid. Periksa kembali di pengaturan.';
      if (res.status === 429) msg = '❌ Rate limit. Tunggu sebentar lalu coba lagi.';
      renderMessage('ai', msg, null, true);
      return;
    }

    const data = await res.json();
    const aiText = data.choices?.[0]?.message?.content || '(Tidak ada respons)';

    convo.messages.push({ role: 'assistant', content: aiText, displayContent: aiText });
    saveConversations();
    renderMessage('ai', aiText);
    scrollBottom();

  } catch (err) {
    removeTyping(typingId);
    renderMessage('ai', '❌ Koneksi gagal. Periksa koneksi internet kamu.', null, true);
  } finally {
    isLoading = false;
    $('send-btn').disabled = false;
    $('user-input').focus();
  }
}

function sendChip(text) {
  sendMessage(text);
}

// ─── RENDER MESSAGE ───────────────────────────────────────
function renderMessage(role, content, media, isError) {
  const container = $('messages');
  const msgDiv = el('div', `msg ${role}`);

  const avatar = el('div', 'msg-avatar');
  avatar.textContent = role === 'user' ? 'KM' : 'AI';

  const body = el('div', 'msg-body');

  // Media
  if (media && media.length > 0) {
    media.forEach(m => {
      if (m.dataUrl) {
        const wrap = el('div', 'msg-media');
        if (m.type === 'image') {
          const img = el('img'); img.src = m.dataUrl; img.alt = m.name;
          wrap.appendChild(img);
        } else if (m.type === 'video') {
          const vid = el('video'); vid.src = m.dataUrl; vid.controls = true;
          wrap.appendChild(vid);
        } else if (m.type === 'audio') {
          const aud = el('audio'); aud.src = m.dataUrl; aud.controls = true;
          wrap.appendChild(aud);
        }
        body.appendChild(wrap);
      } else if (m.name) {
        const badge = el('div', 'msg-file-badge');
        badge.innerHTML = `📎 ${escapeHtml(m.name)}`;
        body.appendChild(badge);
      }
    });
  }

  const bubble = el('div', 'msg-bubble' + (isError ? ' error' : ''));
  bubble.innerHTML = role === 'ai' && !isError ? formatMarkdown(content) : escapeHtml(content);

  const time = el('div', 'msg-time');
  time.textContent = getTime();

  body.appendChild(bubble);
  body.appendChild(time);
  msgDiv.appendChild(avatar);
  msgDiv.appendChild(body);
  container.appendChild(msgDiv);
  scrollBottom();
}

// ─── TYPING INDICATOR ─────────────────────────────────────
function showTyping() {
  const id = 'typing-' + Date.now();
  const msgDiv = el('div', 'msg ai');
  msgDiv.id = id;

  const avatar = el('div', 'msg-avatar');
  avatar.textContent = 'AI';

  const body = el('div', 'msg-body');
  const bubble = el('div', 'msg-bubble');
  bubble.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';

  body.appendChild(bubble);
  msgDiv.appendChild(avatar);
  msgDiv.appendChild(body);
  $('messages').appendChild(msgDiv);
  scrollBottom();
  return id;
}

function removeTyping(id) {
  const el = $(id);
  if (el) el.remove();
}

// ─── FILE UPLOAD ──────────────────────────────────────────
function triggerUpload(type) {
  playClick();
  if (type === 'image') $('file-media').click();
  else if (type === 'audio') $('file-audio').click();
}

function handleMediaUpload(e) {
  const files = e.target.files;
  if (!files.length) return;
  Array.from(files).forEach(file => {
    const reader = new FileReader();
    reader.onload = ev => {
      const dataUrl = ev.target.result;
      const type = file.type.startsWith('image') ? 'image'
                 : file.type.startsWith('video') ? 'video' : 'image';
      pendingMedia.push({ type, dataUrl, name: file.name, mimeType: file.type });
      addPreview({ type, dataUrl, name: file.name });
    };
    reader.readAsDataURL(file);
  });
  e.target.value = '';
}

function handleAudioUpload(e) {
  const files = e.target.files;
  if (!files.length) return;
  Array.from(files).forEach(file => {
    const reader = new FileReader();
    reader.onload = ev => {
      const dataUrl = ev.target.result;
      pendingMedia.push({ type: 'audio', dataUrl, name: file.name, mimeType: file.type });
      addPreview({ type: 'audio', dataUrl, name: file.name });
    };
    reader.readAsDataURL(file);
  });
  e.target.value = '';
}

function addPreview(item) {
  const container = $('media-preview');
  container.classList.remove('hidden');

  const wrap = el('div', 'preview-item');
  const idx = pendingMedia.length - 1;

  if (item.type === 'image') {
    const img = el('img'); img.src = item.dataUrl; img.alt = item.name;
    wrap.appendChild(img);
  } else if (item.type === 'video') {
    const vid = el('video'); vid.src = item.dataUrl; vid.muted = true; vid.style.cssText = 'width:80px;height:80px;object-fit:cover;';
    wrap.appendChild(vid);
  } else {
    const div = el('div', 'preview-audio');
    div.innerHTML = `🎵 ${escapeHtml(item.name)}`;
    wrap.appendChild(div);
  }

  const removeBtn = el('button', 'preview-remove');
  removeBtn.textContent = '✕';
  removeBtn.onclick = () => {
    pendingMedia.splice(idx, 1);
    wrap.remove();
    if (pendingMedia.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
    }
  };
  wrap.appendChild(removeBtn);
  container.appendChild(wrap);
}

// ─── VOICE CHAT ───────────────────────────────────────────
function toggleVoiceChat() {
  playClick();
  $('voice-modal').classList.remove('hidden');
}

function closeVoiceModal() {
  $('voice-modal').classList.add('hidden');
  stopRecording();
  $('voice-btn').classList.remove('active');
  $('voice-orb').classList.remove('listening');
  $('voice-status').textContent = 'Siap mendengarkan...';
  $('voice-transcript').textContent = '';
  $('voice-start-btn').textContent = 'Mulai Bicara';
}

function startRecording() {
  if (isRecording) { stopRecording(); return; }

  // Try Web Speech API first
  if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
    startSpeechRecognition();
  } else if (navigator.mediaDevices) {
    startMicRecording();
  } else {
    alert('Browser tidak mendukung voice input. Gunakan Chrome atau Edge.');
  }
}

function startSpeechRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.lang = 'id-ID';
  recognition.interimResults = true;
  recognition.continuous = false;

  recognition.onstart = () => {
    isRecording = true;
    $('voice-orb').classList.add('listening');
    $('voice-status').textContent = 'Sedang mendengarkan...';
    $('voice-start-btn').textContent = 'Stop';
    $('voice-btn').classList.add('active');
  };

  recognition.onresult = e => {
    const transcript = Array.from(e.results)
      .map(r => r[0].transcript).join('');
    $('voice-transcript').textContent = transcript;
  };

  recognition.onend = () => {
    const text = $('voice-transcript').textContent.trim();
    isRecording = false;
    if (text) {
      $('user-input').value = text;
      autoResize.call($('user-input'));
      closeVoiceModal();
    } else {
      $('voice-status').textContent = 'Tidak terdeteksi. Coba lagi.';
      $('voice-orb').classList.remove('listening');
      $('voice-start-btn').textContent = 'Mulai Bicara';
    }
  };

  recognition.onerror = e => {
    isRecording = false;
    $('voice-status').textContent = 'Error: ' + e.error;
    $('voice-orb').classList.remove('listening');
    $('voice-start-btn').textContent = 'Mulai Bicara';
  };

  recognition.start();
}

function startMicRecording() {
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    isRecording = true;
    $('voice-orb').classList.add('listening');
    $('voice-status').textContent = 'Merekam audio...';
    $('voice-start-btn').textContent = 'Stop & Kirim';
    $('voice-btn').classList.add('active');

    const chunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => chunks.push(e.data);
    mediaRecorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'audio/webm' });
      const reader = new FileReader();
      reader.onload = ev => {
        pendingMedia.push({ type: 'audio', dataUrl: ev.target.result, name: 'voice-message.webm', mimeType: 'audio/webm' });
        addPreview({ type: 'audio', dataUrl: ev.target.result, name: '🎤 Voice message' });
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach(t => t.stop());
      closeVoiceModal();
    };
    mediaRecorder.start();
  }).catch(() => {
    alert('Izin mikrofon ditolak.');
  });
}

function stopRecording() {
  if (recognition) { recognition.stop(); recognition = null; }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') { mediaRecorder.stop(); mediaRecorder = null; }
  isRecording = false;
  $('voice-btn').classList.remove('active');
}

// ─── PARTICLES ────────────────────────────────────────────
function initParticles(canvasId) {
  const canvas = $(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  let w, h, particles;

  function resize() {
    w = canvas.width = canvas.offsetWidth || window.innerWidth;
    h = canvas.height = canvas.offsetHeight || window.innerHeight;
  }

  function mkParticle() {
    return {
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 1.5 + 0.3,
      dx: (Math.random() - 0.5) * 0.4,
      dy: (Math.random() - 0.5) * 0.4,
      alpha: Math.random() * 0.5 + 0.1,
      color: ['#00f5ff','#bf00ff','#0066ff','#ff0080','#00ff88'][Math.floor(Math.random()*5)]
    };
  }

  resize();
  particles = Array.from({ length: 80 }, mkParticle);
  window.addEventListener('resize', resize);

  let raf;
  function draw() {
    ctx.clearRect(0, 0, w, h);

    // Draw connections
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 120) {
          ctx.beginPath();
          ctx.strokeStyle = `rgba(0,245,255,${0.06 * (1 - dist/120)})`;
          ctx.lineWidth = 0.5;
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.stroke();
        }
      }
    }

    // Draw dots
    particles.forEach(p => {
      p.x += p.dx;
      p.y += p.dy;
      if (p.x < 0 || p.x > w) p.dx *= -1;
      if (p.y < 0 || p.y > h) p.dy *= -1;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color + Math.floor(p.alpha * 255).toString(16).padStart(2,'0');
      ctx.fill();
    });

    raf = requestAnimationFrame(draw);
  }

  // Stop previous if any
  if (canvas._raf) cancelAnimationFrame(canvas._raf);
  draw();
  canvas._raf = raf;
}

// ─── SOUND FX ─────────────────────────────────────────────
function playClick() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.08);
  } catch(e) {}
}

// ─── UTILITIES ────────────────────────────────────────────
function autoResize() {
  this.style.height = 'auto';
  this.style.height = Math.min(this.scrollHeight, 160) + 'px';
}

function scrollBottom() {
  const el = $('messages');
  el.scrollTop = el.scrollHeight;
}

function getTime() {
  return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function formatMarkdown(text) {
  let s = text
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    // Code blocks
    .replace(/```(\w*)\n?([\s\S]*?)```/g, (_,l,c) => `<pre><code class="lang-${l}">${c.trim()}</code></pre>`)
    // Inline code
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic
    .replace(/_(.+?)_/g, '<em>$1</em>')
    .replace(/\*(?!\*)(.+?)\*(?!\*)/g, '<em>$1</em>')
    // Headers
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    // Blockquote
    .replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>')
    // Lists
    .replace(/^[-*] (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>[\s\S]+?<\/li>)/g, '<ul>$1</ul>')
    // Numbered list
    .replace(/^\d+\. (.+)$/gm, '<li>$1</li>')
    // Links
    .replace(/\[(.+?)\]\((https?:\/\/[^\)]+)\)/g, '<a href="$2" target="_blank">$1</a>')
    // Paragraphs
    .replace(/\n\n/g, '</p><p>')
    .replace(/\n/g, '<br>');

  if (!s.startsWith('<h') && !s.startsWith('<ul') && !s.startsWith('<pre') && !s.startsWith('<blockquote')) {
    s = `<p>${s}</p>`;
  }
  return s;
}
