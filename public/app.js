const $ = selector => document.querySelector(selector);
const messages = $('#messages');

// State management
let currentToken = localStorage.getItem('owlchemy_token') || localStorage.getItem('study_spark_token') || null;
let currentUser = null;
let currentSessionId = null;
let authMode = 'login'; // 'login' or 'register'
let selectedFile = null;

function getSessionStorageKey(userId) {
  return userId ? `owlchemy_session_id_${userId}` : null;
}

function setActiveSessionId(sessionId) {
  currentSessionId = sessionId || null;
  const key = getSessionStorageKey(currentUser?.id);
  if (key) {
    if (currentSessionId) {
      localStorage.setItem(key, currentSessionId);
    } else {
      localStorage.removeItem(key);
    }
  }
}

/**
 * Helper to build auth headers
 */
function authHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (currentToken) {
    headers['Authorization'] = `Bearer ${currentToken}`;
  }
  return headers;
}

/**
 * Update UI reflecting authentication status
 */
function updateAuthUI(user) {
  currentUser = user;
  const avatar = $('#user-avatar');
  const name = $('#user-name');
  const course = $('#user-course');
  const authActionBtn = $('#auth-action-btn');
  const topAuthText = $('#top-auth-text');

  if (user) {
    const initials = user.name
      ? user.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
      : 'U';
    avatar.textContent = initials;
    name.textContent = user.name;
    course.textContent = user.course || user.email;
    authActionBtn.textContent = 'Sign out';
    authActionBtn.title = 'Sign out of current account';
    topAuthText.textContent = user.name.split(' ')[0];
  } else {
    avatar.textContent = '🦉';
    name.textContent = 'Guest Student';
    course.textContent = 'Sign in to sync notes';
    authActionBtn.textContent = 'Sign in';
    authActionBtn.title = 'Sign in or register';
    topAuthText.textContent = 'Sign in';
  }
}

/**
 * Check if the stored token belongs to a valid user session
 */
async function checkAuthSession() {
  localStorage.removeItem('owlchemy_session_id');
  if (!currentToken) {
    currentSessionId = null;
    updateAuthUI(null);
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      updateAuthUI(data.user);
      currentSessionId = localStorage.getItem(getSessionStorageKey(data.user.id)) || null;
    } else {
      localStorage.removeItem('owlchemy_token');
      localStorage.removeItem('study_spark_token');
      currentToken = null;
      currentSessionId = null;
      updateAuthUI(null);
    }
  } catch (err) {
    console.warn('Could not verify auth session:', err);
    currentSessionId = null;
    updateAuthUI(null);
  }
}

/**
 * Open the authentication modal dialog
 */
function openAuthModal(mode = 'login') {
  authMode = mode;
  const modal = $('#auth-modal');
  const errorEl = $('#auth-error');
  errorEl.style.display = 'none';
  errorEl.textContent = '';

  const tabLogin = $('#tab-login');
  const tabRegister = $('#tab-register');
  const nameGroup = $('#group-name');
  const submitBtn = $('#auth-submit-btn span');
  const modalTitle = $('#auth-modal-title');

  if (mode === 'register') {
    tabLogin.classList.remove('active');
    tabLogin.setAttribute('aria-selected', 'false');
    tabRegister.classList.add('active');
    tabRegister.setAttribute('aria-selected', 'true');
    nameGroup.style.display = 'flex';
    $('#auth-name').required = true;
    submitBtn.textContent = 'Create Account';
    modalTitle.textContent = 'Create OwlChemy Account';
  } else {
    tabRegister.classList.remove('active');
    tabRegister.setAttribute('aria-selected', 'false');
    tabLogin.classList.add('active');
    tabLogin.setAttribute('aria-selected', 'true');
    nameGroup.style.display = 'none';
    $('#auth-name').required = false;
    submitBtn.textContent = 'Sign In';
    modalTitle.textContent = 'Sign In to OwlChemy';
  }

  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => {
    if (mode === 'register') {
      $('#auth-name').focus();
    } else {
      $('#auth-email').focus();
    }
  }, 100);
}

/**
 * Close the authentication modal
 */
function closeAuthModal() {
  const modal = $('#auth-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

let activeActionDialogResolve = null;

function closeActionDialog(result = null) {
  const modal = $('#action-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  if (activeActionDialogResolve) {
    const resolve = activeActionDialogResolve;
    activeActionDialogResolve = null;
    resolve(result);
  }
}

function openActionDialog({ title, message, confirmLabel = 'Continue', icon = '🦉', input = false, inputValue = '', placeholder = '' }) {
  if (activeActionDialogResolve) closeActionDialog(null);
  const modal = $('#action-modal');
  $('#action-modal-title').textContent = title;
  $('#action-modal-message').textContent = message;
  $('#action-modal-icon').textContent = icon;
  $('#action-modal-confirm').textContent = confirmLabel;
  const inputEl = $('#action-modal-input');
  inputEl.value = inputValue;
  inputEl.placeholder = placeholder;
  inputEl.style.display = input ? 'block' : 'none';
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => (input ? inputEl : $('#action-modal-confirm')).focus(), 50);
  return new Promise(resolve => { activeActionDialogResolve = resolve; });
}

$('#action-modal-close')?.addEventListener('click', () => closeActionDialog(null));
$('#action-modal-cancel')?.addEventListener('click', () => closeActionDialog(null));
$('#action-modal-confirm')?.addEventListener('click', () => {
  const input = $('#action-modal-input');
  closeActionDialog(input.style.display !== 'none' ? input.value.trim() : true);
});
$('#action-modal-input')?.addEventListener('keydown', event => {
  if (event.key === 'Enter') $('#action-modal-confirm').click();
});
$('#action-modal')?.addEventListener('click', event => {
  if (event.target === $('#action-modal')) closeActionDialog(null);
});

/**
 * Handle user sign out
 */
async function handleSignOut() {
  if (currentToken) {
    try {
      await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
    } catch (_) {}
  }
  localStorage.removeItem('owlchemy_token');
  localStorage.removeItem('study_spark_token');
  currentToken = null;
  currentSessionId = null;
  messages.innerHTML = '';
  updateAuthUI(null);
  loadSessions();
  loadProgress();
  loadMaterials();
}

/**
 * Open Course Materials & Document Ingestion Modal
 */
function openMaterialsModal(tab = 'list') {
  if (!currentUser) {
    openAuthModal('login');
    return;
  }
  const modal = $('#materials-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  switchMaterialsTab(tab);
  loadMaterials();
}

/**
 * Close Course Materials Modal
 */
function closeMaterialsModal() {
  const modal = $('#materials-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  $('#chunks-preview-container').style.display = 'none';
  $('#materials-list-container').style.display = 'flex';
}

function switchMaterialsTab(tab) {
  const tabList = $('#tab-mat-list');
  const tabUpload = $('#tab-mat-upload');
  const panelList = $('#panel-mat-list');
  const panelUpload = $('#panel-mat-upload');

  if (tab === 'upload') {
    tabList.classList.remove('active');
    tabList.setAttribute('aria-selected', 'false');
    tabUpload.classList.add('active');
    tabUpload.setAttribute('aria-selected', 'true');
    panelList.style.display = 'none';
    panelUpload.style.display = 'flex';
  } else {
    tabUpload.classList.remove('active');
    tabUpload.setAttribute('aria-selected', 'false');
    tabList.classList.add('active');
    tabList.setAttribute('aria-selected', 'true');
    panelUpload.style.display = 'none';
    panelList.style.display = 'flex';
  }
}

/**
 * Load and render ingested course materials
 */
async function loadMaterials() {
  const container = $('#materials-list-container');
  const countBadge = $('#mat-count');

  if (!currentUser) {
    if (countBadge) countBadge.textContent = '0';
    container.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 30px;">Sign in to view and upload your course materials.</div>';
    return;
  }

  try {
    const res = await fetch('/api/documents', { headers: authHeaders() });
    if (res.status === 401) {
      if (countBadge) countBadge.textContent = '0';
      container.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 30px;">Sign in to view and upload your course materials.</div>';
      return;
    }
    const data = await res.json();
    const docs = data.documents || [];

    if (countBadge) countBadge.textContent = docs.length;

    if (docs.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; color: var(--muted); padding: 30px;">
          <p>No course materials uploaded yet.</p>
          <button class="outline-button" id="btn-switch-upload" style="margin: 0 auto;">Upload your first note <span>→</span></button>
        </div>
      `;
      $('#btn-switch-upload')?.addEventListener('click', () => switchMaterialsTab('upload'));
      return;
    }

    container.innerHTML = docs.map(doc => `
      <div class="material-card" data-id="${doc.id}">
        <div class="material-icon">▤</div>
        <div class="material-info">
          <div class="material-title" title="${escapeHtml(doc.name)}">${escapeHtml(doc.name)}</div>
          <div class="material-meta">
            <span class="material-badge">${doc.chunks || 1} knowledge chunk${doc.chunks === 1 ? '' : 's'}</span>
            <span>•</span>
            <span>${doc.isOwner ? 'My upload' : 'Course library'}</span>
          </div>
        </div>
        <div class="material-actions">
          <button type="button" class="action-btn-small btn-view-chunks" data-id="${doc.id}" data-name="${escapeHtml(doc.name)}">View chunks</button>
          ${doc.isOwner ? `<button type="button" class="action-btn-small danger btn-delete-doc" data-id="${doc.id}" title="Delete document">×</button>` : ''}
        </div>
      </div>
    `).join('');

    // Attach inspect chunks click handlers
    container.querySelectorAll('.btn-view-chunks').forEach(btn => {
      btn.addEventListener('click', () => inspectDocumentChunks(btn.dataset.id, btn.dataset.name));
    });

    // Attach delete click handlers
    container.querySelectorAll('.btn-delete-doc').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Are you sure you want to delete this course material and its indexed chunks?')) return;
        await deleteDocument(btn.dataset.id);
      });
    });

  } catch (err) {
    container.innerHTML = '<div style="color: #dc2626; padding: 15px;">Failed to load course materials.</div>';
  }
}

/**
 * View chunks for a specific document in the modal
 */
async function inspectDocumentChunks(docId, docName) {
  const container = $('#materials-list-container');
  const preview = $('#chunks-preview-container');
  const title = $('#chunks-doc-title');
  const list = $('#chunks-list');

  title.textContent = `Chunks for: ${docName}`;
  list.innerHTML = '<div style="color: var(--muted); padding: 10px;">Loading chunks...</div>';
  container.style.display = 'none';
  preview.style.display = 'block';

  try {
    const res = await fetch(`/api/documents/chunks?id=${encodeURIComponent(docId)}`, { headers: authHeaders() });
    const data = await res.json();
    const chunks = data.chunks || [];

    if (chunks.length === 0) {
      list.innerHTML = '<div style="color: var(--muted);">No chunks found for this document.</div>';
      return;
    }

    list.innerHTML = chunks.map(c => `
      <div class="chunk-card">
        <span class="chunk-badge">Chunk #${c.chunk_index + 1} (${c.char_count || c.content.length} chars)</span>
        <div>${escapeHtml(c.content)}</div>
      </div>
    `).join('');

  } catch (err) {
    list.innerHTML = '<div style="color: #dc2626;">Could not load chunks.</div>';
  }
}

$('#close-chunks-btn')?.addEventListener('click', () => {
  $('#chunks-preview-container').style.display = 'none';
  $('#materials-list-container').style.display = 'flex';
});

/**
 * Delete a course material from the knowledge base
 */
async function deleteDocument(docId) {
  try {
    const res = await fetch('/api/documents/delete', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ id: docId })
    });
    if (res.ok) {
      loadMaterials();
    } else {
      alert('Could not delete document.');
    }
  } catch (err) {
    alert('Error connecting to server.');
  }
}

/**
 * Load study sessions from database
 */
/**
 * Load study sessions from database and sync active session
 */
async function loadSessions(preserveMessages = false) {
  const sessionList = $('#session-list');

  if (!currentUser) {
    setActiveSessionId(null);
    if (!preserveMessages) messages.innerHTML = '';
    sessionList.innerHTML = '<div class="session"><div><strong>Sign in to view sessions</strong><small>Your study history is private</small></div></div>';
    return;
  }

  try {
    const response = await fetch('/api/sessions', { headers: authHeaders() });
    if (response.status === 401) {
      setActiveSessionId(null);
      if (!preserveMessages) messages.innerHTML = '';
      sessionList.innerHTML = '<div class="session"><div><strong>Sign in to view sessions</strong><small>Your study history is private</small></div></div>';
      return;
    }
    const data = await response.json();
    if (data.sessions && data.sessions.length > 0) {
      // Pick active session: stored session or default to the first
      const hasActive = data.sessions.some(s => s.id === currentSessionId);
      if (!hasActive) {
        setActiveSessionId(data.sessions[0].id);
      }

      sessionList.innerHTML = data.sessions.map((session) => `
        <div class="session ${session.id === currentSessionId ? 'active' : ''}" data-id="${session.id}">
          <span class="session-icon">${session.icon || '▣'}</span>
          <div class="session-body">
            <strong>${escapeHtml(session.title)}</strong>
            <small>${escapeHtml(session.time || 'Recent')}</small>
          </div>
          <button type="button" class="session-delete-btn" data-id="${session.id}" data-title="${escapeHtml(session.title)}" title="Delete session" aria-label="Delete session">×</button>
        </div>
      `).join('');

      // Click session to select and load its history
      sessionList.querySelectorAll('.session').forEach(el => {
        el.addEventListener('click', async () => {
          sessionList.querySelectorAll('.session').forEach(s => s.classList.remove('active'));
          el.classList.add('active');
          setActiveSessionId(el.dataset.id);
          await loadChatHistory(currentSessionId);
        });
      });

      // Click delete button
      sessionList.querySelectorAll('.session-delete-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation(); // Don't trigger session select
          const sessionId = btn.dataset.id;
          const sessionTitle = btn.dataset.title;
          const shouldDelete = await openActionDialog({
            title: 'Delete study session?',
            message: `This will permanently remove “${sessionTitle}” and its chat history.`,
            confirmLabel: 'Delete session',
            icon: '🗑️'
          });
          if (!shouldDelete) return;

          try {
            const res = await fetch(`/api/sessions?id=${encodeURIComponent(sessionId)}`, {
              method: 'DELETE',
              headers: authHeaders()
            });
            if (res.ok) {
              if (currentSessionId === sessionId) {
                setActiveSessionId(null);
                messages.innerHTML = '';
              }
              await loadSessions();
            } else {
              alert('Could not delete session.');
            }
          } catch (_) {
            alert('Error connecting to server.');
          }
        });
      });

      // Load chat history for the active session unless preserveMessages is set
      if (!preserveMessages && currentSessionId) {
        await loadChatHistory(currentSessionId);
      }

    } else {
      setActiveSessionId(null);
      if (!preserveMessages) messages.innerHTML = '';
      sessionList.innerHTML = '<div class="session"><div><strong>No sessions yet</strong><small>Start asking questions</small></div></div>';
    }
  } catch (error) {
    sessionList.innerHTML = '<div class="session"><div><strong>Could not load sessions</strong><small>API offline</small></div></div>';
  }
}

/**
 * Render a chat message (user or assistant) with interactive citations
 */
function renderChatMessage(msg) {
  const el = document.createElement('div');
  const role = msg.role === 'user' ? 'user' : 'assistant';
  el.className = `message ${role}`;

  const textContainer = document.createElement('div');
  textContainer.className = 'markdown-body';
  if (role === 'assistant') {
    textContainer.innerHTML = renderMarkdown(msg.content);
  } else {
    textContainer.textContent = msg.content;
  }
  el.appendChild(textContainer);

  if (msg.citations && msg.citations.length > 0) {
    const citationBox = document.createElement('div');
    citationBox.className = 'citation-box';

    const citationHeader = document.createElement('div');
    citationHeader.className = 'citation-header';
    citationHeader.innerHTML = `<span>🦉</span> <span>Grounded in ${msg.citations.length} retrieved course passage${msg.citations.length > 1 ? 's' : ''}:</span>`;
    citationBox.appendChild(citationHeader);

    msg.citations.forEach((c) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'citation-pill';
      const matchPct = Math.round((c.score || 0.8) * 100);
      pill.innerHTML = `<span>▤</span> <span>${escapeHtml(c.document)}</span> <small>(${matchPct}% match)</small> ▾`;

      const snippet = document.createElement('div');
      snippet.className = 'citation-snippet';
      snippet.textContent = `"${c.text}"`;

      pill.addEventListener('click', () => {
        snippet.classList.toggle('expanded');
        pill.innerHTML = `<span>▤</span> <span>${escapeHtml(c.document)}</span> <small>(${matchPct}% match)</small> ${snippet.classList.contains('expanded') ? '▴' : '▾'}`;
      });

      citationBox.appendChild(pill);
      citationBox.appendChild(snippet);
    });

    el.appendChild(citationBox);
  }

  messages.appendChild(el);
  return el;
}

/**
 * Load and display persisted chat messages for a session from the database
 */
async function loadChatHistory(sessionId) {
  messages.innerHTML = '';
  if (!sessionId) return;
  try {
    const res = await fetch(`/api/chat/history?sessionId=${encodeURIComponent(sessionId)}`, { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    if (data.messages && data.messages.length > 0) {
      data.messages.forEach(msg => renderChatMessage(msg));
      const last = messages.lastElementChild;
      if (last) last.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  } catch (err) {
    console.warn('Could not load chat history:', err);
  }
}

function resetProgressUI() {
  if ($('#streak-count')) $('#streak-count').textContent = '0 day streak';
  if ($('#mastery-percent')) $('#mastery-percent').textContent = '0%';
  if ($('#mastery-bar')) $('#mastery-bar').style.width = '0%';
  if ($('#mastery-ring-value')) $('#mastery-ring-value').textContent = '0%';
  if ($('#mastery-visual')) $('#mastery-visual').style.setProperty('--mastery', '0%');
  if ($('#stat-questions')) $('#stat-questions').textContent = '0';
  if ($('#focus-topic')) $('#focus-topic').textContent = 'Sign in to track';
  if ($('#stat-quizzes')) $('#stat-quizzes').textContent = '0';
  if ($('#stat-average-score')) $('#stat-average-score').textContent = '—';
  if ($('#stat-weekly-activity')) $('#stat-weekly-activity').textContent = '0';
  if ($('#recent-result')) $('#recent-result').hidden = true;
}

/**
 * Load student learning progress from database
 */
async function loadProgress() {
  if (!currentUser) {
    resetProgressUI();
    return;
  }
  try {
    const res = await fetch('/api/progress', { headers: authHeaders() });
    if (!res.ok) {
      if (res.status === 401) resetProgressUI();
      return;
    }
    const p = await res.json();
    if ($('#streak-count')) $('#streak-count').textContent = `${p.streak || 1} day streak`;
    if ($('#mastery-percent')) $('#mastery-percent').textContent = `${p.mastery || 0}%`;
    if ($('#mastery-bar')) $('#mastery-bar').style.width = `${Math.min(100, Math.max(0, p.mastery || 0))}%`;
    if ($('#mastery-ring-value')) $('#mastery-ring-value').textContent = `${p.mastery || 0}%`;
    if ($('#mastery-visual')) $('#mastery-visual').style.setProperty('--mastery', `${Math.min(100, Math.max(0, p.mastery || 0))}%`);
    if ($('#stat-questions')) $('#stat-questions').textContent = `${p.questions ?? 0}`;
    if ($('#stat-quizzes')) $('#stat-quizzes').textContent = `${p.quizzes ?? 0}`;
    if ($('#stat-average-score')) $('#stat-average-score').textContent = p.quizzes ? `${p.averageQuizScore || 0}%` : '—';
    if ($('#stat-weekly-activity')) $('#stat-weekly-activity').textContent = `${p.weeklyActivity ?? 0}`;
    if ($('#focus-topic') && p.focus) $('#focus-topic').textContent = p.focus;
    if ($('#recent-result')) {
      if (p.recentAttempt) {
        $('#recent-result').hidden = false;
        $('#recent-result-score').textContent = `${p.recentAttempt.score}/${p.recentAttempt.total}`;
        $('#recent-result-title').textContent = `${p.recentAttempt.title} · ${p.recentAttempt.percentage}%`;
      } else {
        $('#recent-result').hidden = true;
      }
    }
  } catch (err) {
    console.warn('Could not load progress snapshot:', err);
  }
}

let activeQuiz = null;
let activeQuizIndex = 0;
let activeQuizAnswers = {};

function openProgressModal() {
  if (!currentUser) {
    openAuthModal('login');
    return;
  }
  const modal = $('#progress-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  loadDetailedProgress();
}

function closeProgressModal() {
  const modal = $('#progress-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

async function loadDetailedProgress() {
  if (!currentUser) return;
  try {
    const [progressRes, quizzesRes] = await Promise.all([
      fetch('/api/progress', { headers: authHeaders() }),
      fetch('/api/quizzes', { headers: authHeaders() })
    ]);
    if (!progressRes.ok || !quizzesRes.ok) throw new Error('Could not load progress');
    const progress = await progressRes.json();
    const quizzes = (await quizzesRes.json()).quizzes || [];
    $('#detail-mastery').textContent = `${progress.mastery || 0}%`;
    $('#detail-mastery-bar').style.width = `${Math.min(100, Math.max(0, progress.mastery || 0))}%`;
    $('#detail-streak').textContent = progress.streak || 0;
    $('#detail-questions').textContent = progress.questions || 0;
    $('#detail-quizzes').textContent = progress.quizzes || 0;
    $('#detail-average-score').textContent = progress.quizzes ? `${progress.averageQuizScore || 0}%` : '—';
    $('#detail-weekly-activity').textContent = progress.weeklyActivity ?? 0;

    const topicList = $('#topic-progress-list');
    topicList.innerHTML = progress.topics?.length ? progress.topics.map(topic => `
      <div class="topic-progress-row"><div><strong>${escapeHtml(topic.topic)}</strong><span>${topic.correct_answers}/${topic.total_answers} correct</span></div><div class="topic-bar"><i style="width:${Math.min(100, topic.mastery || 0)}%"></i></div><b>${topic.mastery || 0}%</b></div>
    `).join('') : '<p class="empty-state">Complete a quiz to see topic trends.</p>';

    const activity = progress.activityByDay || [];
    const maxActivity = Math.max(1, ...activity.map(day => day.count));
    $('#detail-activity-total').textContent = `${progress.weeklyActivity ?? 0} activities`;
    $('#detail-activity-chart').innerHTML = activity.map(day => `
      <div class="activity-day" title="${day.count} activities on ${day.label}"><div class="activity-bar"><i style="height:${Math.max(day.count ? 14 : 4, day.count / maxActivity * 100)}%"></i></div><span>${escapeHtml(day.label)}</span></div>
    `).join('');

    const trend = $('#score-trend');
    const attemptsForTrend = (progress.recentAttempts || []).slice(0, 6).reverse();
    if (attemptsForTrend.length) {
      trend.innerHTML = `<div class="trend-bars">${attemptsForTrend.map(attempt => {
        const percentage = attempt.total ? Math.round(attempt.score / attempt.total * 100) : 0;
        return `<div class="trend-column" title="${escapeHtml(attempt.title)}: ${percentage}%"><strong>${percentage}%</strong><i style="height:${Math.max(8, percentage)}%"></i><span>${new Date(attempt.completed_at).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })}</span></div>`;
      }).join('')}</div>`;
    } else {
      trend.innerHTML = '<p class="empty-state">Complete quizzes to see your trend.</p>';
    }

    const quizList = $('#quiz-list');
    quizList.innerHTML = quizzes.length ? quizzes.map(quiz => `
      <div class="quiz-card"><div><strong>${escapeHtml(quiz.title)}</strong><span>${escapeHtml(quiz.topic)} · ${quiz.questionCount} questions${quiz.attempts ? ` · ${quiz.attempts} attempt${quiz.attempts === 1 ? '' : 's'}` : ''}</span></div><button class="small-primary quiz-start-btn" data-quiz-id="${escapeHtml(quiz.id)}">Start quiz <span>→</span></button></div>
    `).join('') : '<p class="empty-state">No quizzes are available yet.</p>';
    quizList.querySelectorAll('.quiz-start-btn').forEach(button => button.addEventListener('click', () => startQuiz(button.dataset.quizId)));

    const attempts = $('#attempt-list');
    attempts.innerHTML = progress.recentAttempts?.length ? progress.recentAttempts.map(attempt => `
      <div class="attempt-row"><div><strong>${escapeHtml(attempt.title)}</strong><span>${escapeHtml(attempt.topic)} · ${new Date(attempt.completed_at).toLocaleDateString()}</span><div class="attempt-score-track"><i style="width:${attempt.total ? Math.round(attempt.score / attempt.total * 100) : 0}%"></i></div></div><b>${attempt.score}/${attempt.total}</b></div>
    `).join('') : '<p class="empty-state">No quiz attempts yet. Pick a quiz above to get started.</p>';
  } catch (error) {
    console.warn('Could not load detailed progress:', error);
    const quizList = $('#quiz-list');
    if (quizList) {
      quizList.innerHTML = '<p class="empty-state">Quizzes could not be loaded. Refresh the page after restarting the OwlChemy server.</p>';
    }
  }
}

function openQuizModal() {
  const modal = $('#quiz-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeQuizModal() {
  const modal = $('#quiz-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  activeQuiz = null;
}

async function startQuiz(quizId) {
  try {
    const response = await fetch(`/api/quizzes?id=${encodeURIComponent(quizId)}`, { headers: authHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Quiz unavailable');
    activeQuiz = data.quiz;
    activeQuizIndex = 0;
    activeQuizAnswers = {};
    $('#quiz-topic-label').textContent = activeQuiz.topic;
    $('#quiz-modal-title').textContent = activeQuiz.title;
    closeProgressModal();
    openQuizModal();
    renderQuizQuestion();
  } catch (error) {
    alert(error.message);
  }
}

function renderQuizQuestion() {
  if (!activeQuiz) return;
  const question = activeQuiz.questions[activeQuizIndex];
  const selected = activeQuizAnswers[question.id] || '';
  $('#quiz-player').innerHTML = `
    <div class="quiz-progress-label">Question ${activeQuizIndex + 1} of ${activeQuiz.questions.length}</div>
    <div class="quiz-progress-track"><i style="width:${((activeQuizIndex + 1) / activeQuiz.questions.length) * 100}%"></i></div>
    <h3 class="quiz-question">${escapeHtml(question.prompt)}</h3>
    <div class="quiz-options">${question.options.map((option, index) => { const letter = String.fromCharCode(65 + index); return `<label class="quiz-option ${selected === letter ? 'selected' : ''}"><input type="radio" name="quiz-answer" value="${letter}" ${selected === letter ? 'checked' : ''}/><span class="option-letter">${letter}</span><span>${escapeHtml(option)}</span></label>`; }).join('')}</div>
    <div class="quiz-actions"><button type="button" class="link-btn" id="quiz-back-btn" ${activeQuizIndex === 0 ? 'disabled' : ''}>← Back</button><button type="button" class="small-primary" id="quiz-next-btn">${activeQuizIndex === activeQuiz.questions.length - 1 ? 'Submit quiz' : 'Next question'} <span>→</span></button></div>
  `;
  $('#quiz-player').querySelectorAll('input[name="quiz-answer"]').forEach(input => input.addEventListener('change', event => {
    activeQuizAnswers[question.id] = event.target.value;
    renderQuizQuestion();
  }));
  $('#quiz-back-btn').addEventListener('click', () => { activeQuizIndex -= 1; renderQuizQuestion(); });
  $('#quiz-next-btn').addEventListener('click', async () => {
    if (!activeQuizAnswers[question.id]) return;
    if (activeQuizIndex < activeQuiz.questions.length - 1) {
      activeQuizIndex += 1;
      renderQuizQuestion();
    } else {
      await submitActiveQuiz();
    }
  });
}

async function submitActiveQuiz() {
  const response = await fetch('/api/quizzes/submit', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ quizId: activeQuiz.id, answers: activeQuizAnswers }) });
  const data = await response.json();
  if (!response.ok) { alert(data.error || 'Could not submit quiz'); return; }
  const result = data.result;
  $('#quiz-player').innerHTML = `
    <div class="quiz-result"><span class="eyebrow">QUIZ COMPLETE</span><strong>${result.score}/${result.total}</strong><p>${result.percentage}% — ${result.percentage >= 80 ? 'Great work.' : 'Use the review below to strengthen the gaps.'}</p></div>
    <div class="quiz-review">${result.review.map(item => `<div class="review-item ${item.correct ? 'correct' : 'incorrect'}"><strong>${item.correct ? '✓' : '×'} ${escapeHtml(item.prompt)}</strong><span>Your answer: ${item.selected ? escapeHtml(item.selected) : 'Not answered'} · Correct: ${escapeHtml(item.correctAnswer)}</span><p>${escapeHtml(item.explanation)}</p></div>`).join('')}</div>
    <div class="quiz-actions"><button type="button" class="small-primary" id="quiz-done-btn">Back to progress <span>→</span></button></div>
  `;
  $('#quiz-done-btn').addEventListener('click', () => { closeQuizModal(); openProgressModal(); });
  loadProgress();
}

/**
 * Safely escape HTML to prevent XSS
 */
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Render the small Markdown subset used by model responses. The source is
 * escaped before formatting so model output cannot inject arbitrary HTML.
 */
function renderMarkdown(markdown) {
  const normalized = String(markdown || '')
    // Some providers return Markdown with literal backslashes before syntax.
    .replace(/\\(?=[#*_`\[\]-])/g, '');
  const lines = escapeHtml(normalized).split(/\r?\n/);
  const output = [];
  let listType = null;
  let inCodeBlock = false;

  const closeList = () => {
    if (listType) output.push(`</${listType}>`);
    listType = null;
  };

  const inline = value => value
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/_([^_]+)_/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCodeBlock) {
        output.push('</code></pre>');
      } else {
        closeList();
        output.push('<pre><code>');
      }
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      output.push(`${line}\n`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);

    if (heading) {
      closeList();
      const level = heading[1].length;
      output.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      const nextType = bullet ? 'ul' : 'ol';
      if (listType !== nextType) {
        closeList();
        listType = nextType;
        output.push(`<${listType}>`);
      }
      output.push(`<li>${inline((bullet || numbered)[1])}</li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      output.push(`<p>${inline(line)}</p>`);
    }
  }

  if (inCodeBlock) output.push('</code></pre>');
  closeList();
  return output.join('');
}

/**
 * Append message element to the chat stream
 */
function addMessage(text, kind) {
  const el = document.createElement('div');
  el.className = `message ${kind}`;
  el.textContent = text;
  messages.appendChild(el);
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return el;
}

/**
 * Ask OwlChemy: sends prompt to the LLM backend with retrieved course context
 */
async function askOwlChemy(prompt) {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) return false;

  if (!currentUser) {
    openAuthModal('login');
    return false;
  }

  addMessage(cleanPrompt, 'user');

  // Loading typing indicator
  const typing = document.createElement('div');
  typing.className = 'message assistant';
  typing.innerHTML = '<div class="typing"><i></i><i></i><i></i></div>';
  messages.appendChild(typing);
  typing.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        message: cleanPrompt,
        sessionId: currentSessionId
      })
    });

    if (response.status === 401) {
      typing.remove();
      await handleSignOut();
      openAuthModal('login');
      return false;
    }

    const data = await response.json();
    typing.innerHTML = ''; // Clear typing dots

    if (data.answer) {
      const textContainer = document.createElement('div');
      textContainer.className = 'markdown-body';
      textContainer.innerHTML = renderMarkdown(data.answer);
      typing.appendChild(textContainer);

      // Interactive Citations display
      if (data.citations && data.citations.length > 0) {
        const citationBox = document.createElement('div');
        citationBox.className = 'citation-box';

        const citationHeader = document.createElement('div');
        citationHeader.className = 'citation-header';
        citationHeader.innerHTML = `<span>🦉</span> <span>Grounded in ${data.citations.length} retrieved course passage${data.citations.length > 1 ? 's' : ''}:</span>`;
        citationBox.appendChild(citationHeader);

        data.citations.forEach((c, idx) => {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'citation-pill';
          const matchPct = Math.round((c.score || 0.8) * 100);
          pill.innerHTML = `<span>▤</span> <span>${escapeHtml(c.document)}</span> <small>(${matchPct}% match)</small> ▾`;

          const snippet = document.createElement('div');
          snippet.className = 'citation-snippet';
          snippet.textContent = `"${c.text}"`;

          pill.addEventListener('click', () => {
            snippet.classList.toggle('expanded');
            pill.innerHTML = `<span>▤</span> <span>${escapeHtml(c.document)}</span> <small>(${matchPct}% match)</small> ${snippet.classList.contains('expanded') ? '▴' : '▾'}`;
          });

          citationBox.appendChild(pill);
          citationBox.appendChild(snippet);
        });

        typing.appendChild(citationBox);
      }

      // If simulated fallback notice
      if (data.demo && !data.provider?.startsWith('huggingface:')) {
        const hint = document.createElement('small');
        hint.style.display = 'block';
        hint.style.marginTop = '8px';
        hint.style.color = '#8b6f38';
        hint.style.fontStyle = 'italic';
        hint.textContent = '✦ RAG context simulated · Set HUGGINGFACE_API_TOKEN in .env for live Llama inference';
        typing.appendChild(hint);
      }
    } else {
      typing.textContent = data.error || 'OwlChemy could not generate a response. Please try again.';
    }

    // Refresh progress stats
    loadProgress();

    if (data.sessionId && data.sessionId !== currentSessionId) {
      setActiveSessionId(data.sessionId);
      loadSessions(true);
    }

    return true;
  } catch (error) {
    typing.textContent = 'OwlChemy is currently unreachable. Please check your local server.';
    return false;
  }
}

// ============================================================================
// Event Listeners
// ============================================================================

// Chat submission
$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = $('#message-input');
  const text = input.value;
  if (!text.trim()) return;
  if (!currentUser) {
    openAuthModal('login');
    return;
  }
  input.value = '';
  input.style.height = 'auto';
  await askOwlChemy(text);
});

$('#message-input').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    $('#chat-form').requestSubmit();
  }
});

$('#message-input').addEventListener('input', event => {
  event.target.style.height = 'auto';
  event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px`;
});

// Prompt cards click
document.querySelectorAll('[data-prompt]').forEach(button => {
  button.addEventListener('click', () => {
    const prompt = button.dataset.prompt;
    $('#message-input').value = prompt;
    $('#message-input').focus();
    if (button.classList.contains('outline-button')) {
      askOwlChemy(prompt);
    }
  });
});

// New study session creation
async function createNewSession(customTitle = null) {
  if (!currentUser) {
    openAuthModal('login');
    return;
  }
  const titleInput = customTitle || await openActionDialog({
    title: 'Start a new study session',
    message: 'Give this session a name so you can find it later.',
    confirmLabel: 'Create session',
    input: true,
    inputValue: 'Biology study session',
    placeholder: 'e.g. Cellular respiration review'
  });
  if (titleInput === null) return; // User cancelled prompt
  const title = titleInput.trim() || 'New study session';
  messages.innerHTML = '';
  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ title })
    });
    if (res.ok) {
      const data = await res.json();
      setActiveSessionId(data.session.id);
      await loadSessions(true);
      addMessage(`Started new session: ${data.session.title}`, 'assistant');
    }
  } catch (_) {}
  $('#message-input').focus();
}

$('#new-session')?.addEventListener('click', () => createNewSession());
$('#add-session-btn')?.addEventListener('click', () => createNewSession());

// Course Materials Modal triggers
$('#attach-btn')?.addEventListener('click', () => openMaterialsModal('list'));
$('#nav-materials-link')?.addEventListener('click', (e) => {
  e.preventDefault();
  openMaterialsModal('list');
});
$('#open-materials-topbar')?.addEventListener('click', () => openMaterialsModal('list'));
$('.close-insights')?.addEventListener('click', () => {
  $('.app-shell').classList.add('insights-closed');
});
$('#show-insights-topbar')?.addEventListener('click', () => {
  $('.app-shell').classList.remove('insights-closed');
});
$('#nav-progress-link')?.addEventListener('click', event => {
  event.preventDefault();
  openProgressModal();
});
$('#show-insights-topbar')?.addEventListener('dblclick', openProgressModal);
$('#progress-modal-close')?.addEventListener('click', closeProgressModal);
$('#progress-modal')?.addEventListener('click', event => {
  if (event.target === $('#progress-modal')) closeProgressModal();
});
$('#quiz-modal-close')?.addEventListener('click', closeQuizModal);
$('#quiz-modal')?.addEventListener('click', event => {
  if (event.target === $('#quiz-modal')) closeQuizModal();
});

$('#tab-mat-list')?.addEventListener('click', () => switchMaterialsTab('list'));
$('#tab-mat-upload')?.addEventListener('click', () => switchMaterialsTab('upload'));

$('#materials-modal-close')?.addEventListener('click', closeMaterialsModal);
$('#materials-modal')?.addEventListener('click', event => {
  if (event.target === $('#materials-modal')) closeMaterialsModal();
});

// File dropzone & file input handling
const dropzone = $('#file-dropzone');
const fileInput = $('#file-input');
const dropzoneLabel = $('#dropzone-label');

if (dropzone && fileInput) {
  dropzone.addEventListener('click', () => fileInput.click());

  dropzone.addEventListener('dragover', e => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));

  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.length) {
      handleSelectedFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', e => {
    if (e.target.files?.length) {
      handleSelectedFile(e.target.files[0]);
    }
  });
}

function handleSelectedFile(file) {
  selectedFile = file;
  dropzoneLabel.textContent = `Selected: ${file.name} (${Math.round(file.size / 1024)} KB)`;
  if (!$('#doc-name-input').value.trim()) {
    $('#doc-name-input').value = file.name.replace(/\.[^/.]+$/, '');
  }
}

// Upload / Add document form submission
$('#upload-doc-form')?.addEventListener('submit', async event => {
  event.preventDefault();
  const title = $('#doc-name-input').value.trim();
  const textContent = $('#doc-text-input').value.trim();
  const statusEl = $('#upload-status');
  const submitBtn = $('#doc-submit-btn');

  statusEl.style.display = 'none';
  statusEl.textContent = '';
  submitBtn.disabled = true;
  submitBtn.querySelector('span').textContent = 'Extracting & Chunking...';

  try {
    let payload = {};
    let endpoint = '/api/documents';

    if (selectedFile) {
      endpoint = '/api/documents/upload';
      const isText = selectedFile.type.includes('text') || selectedFile.name.endsWith('.txt') || selectedFile.name.endsWith('.md') || selectedFile.name.endsWith('.json');

      if (isText) {
        const text = await selectedFile.text();
        payload = {
          name: title,
          filename: selectedFile.name,
          content: text
        };
      } else {
        // Encode binary (e.g. PDF) as base64
        const arrayBuffer = await selectedFile.arrayBuffer();
        const base64 = btoa(new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        payload = {
          name: title,
          filename: selectedFile.name,
          base64: true,
          fileData: base64
        };
      }
    } else if (textContent) {
      payload = {
        name: title,
        content: textContent
      };
    } else {
      throw new Error('Please select a file or paste note text to ingest.');
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to ingest document');
    }

    // Reset form
    $('#doc-name-input').value = '';
    $('#doc-text-input').value = '';
    selectedFile = null;
    dropzoneLabel.textContent = 'Click or drag & drop a course file here';

    // Switch to materials list and reload
    switchMaterialsTab('list');
    await loadMaterials();

    addMessage(`📚 Successfully ingested "${title}" (${data.document?.chunks || 'multiple'} chunks indexed). OwlChemy is now ready to use this in your tutoring sessions!`, 'assistant');

  } catch (err) {
    statusEl.textContent = err.message;
    statusEl.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    submitBtn.querySelector('span').textContent = 'Ingest & Index Material';
  }
});

// Help button
$('#help-btn')?.addEventListener('click', () => {
  alert(
    '🦉 OwlChemy Help & Guide:\n\n' +
    '1. Ask anything in the chat box or pick a suggested topic card.\n' +
    '2. Click "Materials" to upload course slides, PDFs, or lecture notes.\n' +
    '3. OwlChemy chunks and indexes your notes, retrieving the most relevant passages for every question.\n' +
    '4. Click the citation badges beneath answers to see the exact excerpts referenced.\n' +
    '5. Sign in to save your sessions and sync your learning progress!'
  );
});

// Auth modal triggers
$('#auth-action-btn').addEventListener('click', () => {
  if (currentUser) {
    openActionDialog({
      title: 'Sign out of OwlChemy?',
      message: `You are signed in as ${currentUser.name}. Your saved sessions will remain available when you sign back in.`,
      confirmLabel: 'Sign out',
      icon: '👋'
    }).then(shouldSignOut => { if (shouldSignOut) handleSignOut(); });
  } else {
    openAuthModal('login');
  }
});

$('#top-auth-btn').addEventListener('click', () => {
  if (currentUser) {
    openActionDialog({
      title: 'Sign out of OwlChemy?',
      message: `You are signed in as ${currentUser.name}. Your saved sessions will remain available when you sign back in.`,
      confirmLabel: 'Sign out',
      icon: '👋'
    }).then(shouldSignOut => { if (shouldSignOut) handleSignOut(); });
  } else {
    openAuthModal('login');
  }
});

$('#modal-trigger-card')?.addEventListener('click', () => {
  if (!currentUser) {
    openAuthModal('register');
  } else {
    alert(`OwlChemy Profile:\n\nSigned in as: ${currentUser.name}\nEmail: ${currentUser.email}\nCourse: ${currentUser.course}`);
  }
});

$('#tab-login').addEventListener('click', () => openAuthModal('login'));
$('#tab-register').addEventListener('click', () => openAuthModal('register'));

$('#auth-modal-close').addEventListener('click', closeAuthModal);
$('#auth-modal').addEventListener('click', event => {
  if (event.target === $('#auth-modal')) closeAuthModal();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if ($('#action-modal').classList.contains('open')) closeActionDialog(null);
    if ($('#auth-modal').classList.contains('open')) closeAuthModal();
    if ($('#materials-modal').classList.contains('open')) closeMaterialsModal();
    if ($('#progress-modal').classList.contains('open')) closeProgressModal();
    if ($('#quiz-modal').classList.contains('open')) closeQuizModal();
  }
});

// Auth form submit
$('#auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const errorEl = $('#auth-error');
  const submitBtn = $('#auth-submit-btn');
  errorEl.style.display = 'none';
  errorEl.textContent = '';
  submitBtn.disabled = true;

  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  const name = $('#auth-name').value.trim();

  try {
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const payload = authMode === 'register' ? { email, password, name } : { email, password };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Authentication failed');
    }

    currentToken = data.token;
    localStorage.setItem('owlchemy_token', currentToken);
    messages.innerHTML = '';
    updateAuthUI(data.user);
    currentSessionId = localStorage.getItem(getSessionStorageKey(data.user.id)) || null;
    closeAuthModal();

    $('#auth-password').value = '';

    await loadSessions();
    await loadProgress();
    await loadMaterials();

    if (messages.children.length === 0) {
      addMessage(`Welcome, ${data.user.name}! Ask a question or upload course notes to get started.`, 'assistant');
    }

  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
  }
});

// Initial boot
(async function init() {
  await checkAuthSession();
  await loadSessions();
  await loadProgress();
  await loadMaterials();
})();
