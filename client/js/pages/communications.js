// Communications Hub Controller — Targeted Announcements, Two-Way Messages, PTM, Web Push & Preferences
// 100% i18n-driven via window.I18n (EN / HI / KN live switching, zero hard-coded UI strings)

let currentUser = null;
let cachedAnnouncements = [];
let cachedThreads = [];
let cachedPtmSlots = [];
let cachedPushSubs = [];

function t(key, vars) {
  return window.I18n ? window.I18n.t(key, vars) : key;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

document.addEventListener('DOMContentLoaded', async () => {
  currentUser = typeof getUser === 'function' ? getUser() : null;
  if (!currentUser) return;

  await window.I18n.init();

  const homeLink = document.getElementById('commBackHomeLink');
  if (homeLink) {
    homeLink.href =
      currentUser.role === 'student'
        ? 'student-dashboard.html'
        : currentUser.role === 'parent'
          ? 'parent-dashboard.html'
          : 'dashboard.html';
  }

  const isStaff = ['admin', 'hod', 'coordinator', 'teacher'].includes(currentUser.role);
  if (isStaff) {
    document.getElementById('postAnnouncementCard').style.display = 'block';
    document.getElementById('publishPtmCard').style.display = 'block';
  }
  if (currentUser.role === 'student' || currentUser.role === 'parent') {
    document.getElementById('startThreadCard').style.display = 'block';
    loadFacultyDirectory();
  }

  document.querySelectorAll('.comm-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.commTab));
  });

  document
    .getElementById('postAnnouncementForm')
    ?.addEventListener('submit', handlePostAnnouncement);
  document.getElementById('startThreadForm')?.addEventListener('submit', handleStartThread);
  document.getElementById('publishPtmForm')?.addEventListener('submit', handlePublishPtm);
  document.getElementById('preferencesForm')?.addEventListener('submit', handleSavePreferences);
  document.getElementById('subscribePushBtn')?.addEventListener('click', handleSubscribePush);
  document.getElementById('testPushBtn')?.addEventListener('click', handleTestPush);

  document
    .getElementById('announcementsFeed')
    ?.addEventListener('click', handleAnnouncementActions);
  document.getElementById('threadsContainer')?.addEventListener('click', handleThreadActions);
  document.getElementById('threadsContainer')?.addEventListener('submit', handleThreadReply);
  document.getElementById('ptmSlotsBody')?.addEventListener('click', handlePtmActions);
  document
    .getElementById('pushSubscriptionsList')
    ?.addEventListener('click', handlePushListActions);

  // Re-render dynamic sections live whenever language changes
  window.addEventListener('i18n:changed', () => {
    renderAnnouncements();
    renderThreads();
    renderPtmSlots();
    renderPushSubscriptions();
  });

  await Promise.all([
    loadAnnouncements(),
    loadThreads(),
    loadPtmSlots(),
    loadPreferences(),
    loadPushSubscriptions()
  ]);
});

function switchTab(tabName) {
  document.querySelectorAll('.comm-tab-panel').forEach((p) => {
    p.style.display = p.id === `tab-${tabName}` ? 'block' : 'none';
  });
  document.querySelectorAll('.comm-tab-btn').forEach((btn) => {
    const active = btn.dataset.commTab === tabName;
    btn.className = `btn ${active ? 'btn-primary' : 'btn-secondary'} btn-sm comm-tab-btn`;
    btn.setAttribute('aria-selected', String(active));
  });
}

// ---------- 1. Announcements ----------

async function loadAnnouncements() {
  try {
    const res = await apiFetch('/comm/announcements');
    cachedAnnouncements = res.data || [];
    renderAnnouncements();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

function renderAnnouncements() {
  const el = document.getElementById('announcementsFeed');
  if (!el) return;
  if (!cachedAnnouncements.length) {
    el.innerHTML = `<div style="text-align:center; padding:24px; color:var(--text-muted);">${escapeHTML(t('comm.ann.empty'))}</div>`;
    return;
  }

  el.innerHTML = cachedAnnouncements
    .map((a) => {
      const badges = [];
      if (a.pinned)
        badges.push(`<span class="badge badge-warning">${escapeHTML(t('comm.ann.pinned'))}</span>`);
      if (a.acknowledgementRequired) {
        badges.push(
          `<span class="badge ${a.hasAcknowledged ? 'badge-success' : 'badge-danger'}">${escapeHTML(a.hasAcknowledged ? t('comm.ann.acknowledged') : t('comm.ann.ackRequired'))}</span>`
        );
      }
      if (a.targetDepartment)
        badges.push(`<span class="badge badge-info">${escapeHTML(a.targetDepartment)}</span>`);
      if (a.targetSemester)
        badges.push(
          `<span class="badge badge-neutral">S${Number(a.targetSemester)}${a.targetSection ? `-${escapeHTML(a.targetSection)}` : ''}</span>`
        );

      const attachHtml = a.attachment?.storageKey
        ? `<button type="button" class="btn btn-secondary btn-sm" data-download-attach="${escapeHTML(a._id)}"><i class="fas fa-paperclip" aria-hidden="true"></i> ${escapeHTML(a.attachment.fileName || t('comm.ann.downloadAttach'))}</button>`
        : '';

      const readBtn = !a.hasRead
        ? `<button type="button" class="btn btn-secondary btn-sm" data-read-ann="${escapeHTML(a._id)}">${escapeHTML(t('comm.ann.markRead'))}</button>`
        : '';
      const ackBtn =
        a.acknowledgementRequired && !a.hasAcknowledged
          ? `<button type="button" class="btn btn-primary btn-sm" data-ack-ann="${escapeHTML(a._id)}">${escapeHTML(t('comm.ann.ackBtn'))}</button>`
          : '';

      return `
        <article style="padding:14px; border-radius:10px; border:1px solid var(--border-color); background:var(--surface-subtle);">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
            <div>
              <h4 style="margin:0 0 4px; font-size:14.5px; font-weight:700;">${escapeHTML(a.title)}</h4>
              <div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(a.createdByName)} · ${formatDate(a.createdAt)} · ${escapeHTML(t('comm.ann.receiptsMeta', { reads: a.readCount || 0, acks: a.acknowledgedCount || 0 }))}</div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">${badges.join('')}</div>
          </div>
          <p style="margin:10px 0; font-size:13px; white-space:pre-wrap;">${escapeHTML(a.body)}</p>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">${attachHtml}${readBtn}${ackBtn}</div>
        </article>
      `;
    })
    .join('');
}

async function handlePostAnnouncement(e) {
  e.preventDefault();
  try {
    let attachment = null;
    const fileInput = document.getElementById('annAttachment');
    if (fileInput?.files?.length) {
      const file = fileInput.files[0];
      const base64Data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('File read error'));
        r.readAsDataURL(file);
      });
      attachment = { fileName: file.name, mimeType: file.type, base64Data };
    }

    await apiFetch('/comm/announcements', {
      method: 'POST',
      body: {
        title: document.getElementById('annTitle').value.trim(),
        body: document.getElementById('annBody').value.trim(),
        targetDepartment: document.getElementById('annDept').value,
        targetSemester: document.getElementById('annSem').value || null,
        targetSection: document.getElementById('annSec').value.trim(),
        expiresAt: document.getElementById('annExpiry').value || null,
        pinned: document.getElementById('annPinned').checked,
        acknowledgementRequired: document.getElementById('annAckRequired').checked,
        attachment
      }
    });
    document.getElementById('postAnnouncementForm').reset();
    showToast(t('status.saved'), t('comm.ann.postBtn'), 'success');
    await loadAnnouncements();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handleAnnouncementActions(e) {
  const readBtn = e.target.closest('[data-read-ann]');
  if (readBtn) {
    try {
      await apiFetch(`/comm/announcements/${readBtn.dataset.readAnn}/read`, {
        method: 'POST',
        body: {}
      });
      await loadAnnouncements();
    } catch (err) {
      showToast(t('status.error'), err.message, 'error');
    }
    return;
  }

  const ackBtn = e.target.closest('[data-ack-ann]');
  if (ackBtn) {
    try {
      await apiFetch(`/comm/announcements/${ackBtn.dataset.ackAnn}/acknowledge`, {
        method: 'POST',
        body: {}
      });
      showToast(t('status.saved'), t('comm.ann.acknowledged'), 'success');
      await loadAnnouncements();
    } catch (err) {
      showToast(t('status.error'), err.message, 'error');
    }
    return;
  }

  const attachBtn = e.target.closest('[data-download-attach]');
  if (attachBtn) {
    const token = getToken();
    const resp = await fetch(
      `/api/v1/comm/announcements/${attachBtn.dataset.downloadAttach}/attachment`,
      {
        headers: { Authorization: `Bearer ${token}` }
      }
    );
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'announcement-attachment';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

// ---------- 2. Two-Way Messaging ----------

async function loadFacultyDirectory() {
  try {
    const res = await apiFetch('/comm/threads/directory');
    const sel = document.getElementById('msgFacultySelect');
    if (!sel) return;
    sel.innerHTML = (res.data || [])
      .map(
        (f) =>
          `<option value="${escapeHTML(f._id)}">${escapeHTML(f.name)} (${escapeHTML(f.department || f.role)})</option>`
      )
      .join('');
  } catch (_err) {}
}

async function loadThreads() {
  try {
    const res = await apiFetch('/comm/threads');
    cachedThreads = res.data || [];
    renderThreads();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

function renderThreads() {
  const container = document.getElementById('threadsContainer');
  if (!container) return;
  if (!cachedThreads.length) {
    container.innerHTML = `<div style="text-align:center; padding:24px; color:var(--text-muted);">${escapeHTML(t('comm.msg.empty'))}</div>`;
    return;
  }

  const canModerate = currentUser.role === 'hod' || currentUser.role === 'admin';
  container.innerHTML = cachedThreads
    .map((th) => {
      const oh = th.officeHoursStatus || {};
      const ohBadge = oh.withinOfficeHours
        ? `<span class="badge badge-success">${escapeHTML(t('comm.msg.officeHoursIn'))}</span>`
        : `<span class="badge badge-warning">${escapeHTML(t('comm.msg.officeHoursOut'))}</span>`;
      const lastMsg = th.messages?.[th.messages.length - 1];
      const modControls = canModerate
        ? `<div style="display:flex; gap:6px;">
             ${lastMsg ? `<button type="button" class="btn btn-secondary btn-sm" data-mod-redact="${escapeHTML(th._id)}" data-msg-id="${escapeHTML(lastMsg._id)}">${escapeHTML(t('comm.msg.moderateRedact'))}</button>` : ''}
             <button type="button" class="btn btn-danger btn-sm" data-mod-close="${escapeHTML(th._id)}">${escapeHTML(t('comm.msg.moderateClose'))}</button>
           </div>`
        : '';

      const msgsHtml = (th.messages || [])
        .map(
          (m) => `
          <div style="padding:8px 10px; border-radius:8px; background:var(--surface-card); border:1px solid var(--border-color); font-size:12.5px;">
            <strong>${escapeHTML(m.senderName)}</strong> <small style="color:var(--text-muted);">(${escapeHTML(m.senderRole)})</small>
            <div style="margin-top:4px;">${escapeHTML(m.body)}</div>
          </div>`
        )
        .join('');

      const replyForm =
        th.status !== 'closed'
          ? `<form class="thread-reply-form" data-thread-id="${escapeHTML(th._id)}" style="display:flex; gap:8px; margin-top:10px;">
               <input type="text" class="form-control thread-reply-input" placeholder="${escapeHTML(t('comm.msg.replyPlaceholder'))}" required>
               <button type="submit" class="btn btn-primary btn-sm">${escapeHTML(t('comm.msg.replyBtn'))}</button>
             </form>`
          : '';

      return `
        <div style="padding:14px; border-radius:10px; border:1px solid var(--border-color); background:var(--surface-subtle);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <div>
              <strong>${escapeHTML(th.subject)}</strong>
              <div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(th.participantName)} &harr; ${escapeHTML(th.facultyName)}</div>
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">${ohBadge}${modControls}</div>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">${msgsHtml}</div>
          ${replyForm}
        </div>
      `;
    })
    .join('');
}

async function handleStartThread(e) {
  e.preventDefault();
  try {
    await apiFetch('/comm/threads', {
      method: 'POST',
      body: {
        facultyId: document.getElementById('msgFacultySelect').value,
        subject: document.getElementById('msgSubjectInput').value.trim(),
        body: document.getElementById('msgBodyInput').value.trim()
      }
    });
    document.getElementById('startThreadForm').reset();
    showToast(t('status.saved'), t('comm.msg.sendBtn'), 'success');
    await loadThreads();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handleThreadReply(e) {
  const form = e.target.closest('.thread-reply-form');
  if (!form) return;
  e.preventDefault();
  const input = form.querySelector('.thread-reply-input');
  try {
    await apiFetch(`/comm/threads/${form.dataset.threadId}/messages`, {
      method: 'POST',
      body: { body: input.value.trim() }
    });
    input.value = '';
    await loadThreads();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handleThreadActions(e) {
  const closeBtn = e.target.closest('[data-mod-close]');
  if (closeBtn) {
    await apiFetch(`/comm/threads/${closeBtn.dataset.modClose}/moderate`, {
      method: 'POST',
      body: { action: 'close' }
    });
    await loadThreads();
    return;
  }
  const redactBtn = e.target.closest('[data-mod-redact]');
  if (redactBtn) {
    await apiFetch(`/comm/threads/${redactBtn.dataset.modRedact}/moderate`, {
      method: 'POST',
      body: { action: 'redact_message', messageId: redactBtn.dataset.msgId }
    });
    await loadThreads();
  }
}

// ---------- 3. PTM Scheduler ----------

async function loadPtmSlots() {
  try {
    const res = await apiFetch('/comm/ptm/slots');
    cachedPtmSlots = res.data || [];
    renderPtmSlots();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

function renderPtmSlots() {
  const tbody = document.getElementById('ptmSlotsBody');
  if (!tbody) return;
  if (!cachedPtmSlots.length) {
    tbody.innerHTML = `<tr><td style="text-align:center; padding:24px; color:var(--text-muted);">${escapeHTML(t('comm.ptm.empty'))}</td></tr>`;
    return;
  }

  const isStaff = ['admin', 'hod', 'coordinator', 'teacher'].includes(currentUser.role);
  tbody.innerHTML = cachedPtmSlots
    .map((s) => {
      const statusBadge =
        s.status === 'booked'
          ? `<span class="badge badge-success">${escapeHTML(t('comm.ptm.statusBooked'))}</span>`
          : `<span class="badge badge-info">${escapeHTML(t('comm.ptm.statusAvailable'))}</span>`;
      const bookBtn =
        s.status === 'available' && (currentUser.role === 'parent' || currentUser.role === 'admin')
          ? `<button type="button" class="btn btn-primary btn-sm" data-book-ptm="${escapeHTML(s._id)}">${escapeHTML(t('comm.ptm.bookBtn'))}</button>`
          : '';
      const icsBtn = `<button type="button" class="btn btn-secondary btn-sm" data-ics-ptm="${escapeHTML(s._id)}" data-ics-date="${escapeHTML(s.dateString)}"><i class="fas fa-calendar-plus" aria-hidden="true"></i> ${escapeHTML(t('comm.ptm.downloadIcs'))}</button>`;
      const remindBtn =
        s.status === 'booked' && isStaff
          ? `<button type="button" class="btn btn-secondary btn-sm" data-remind-ptm="${escapeHTML(s._id)}">${escapeHTML(t('comm.ptm.remindBtn'))}</button>`
          : '';

      return `
        <tr>
          <td><strong>${escapeHTML(s.dateString)}</strong> · ${escapeHTML(s.startTime)}-${escapeHTML(s.endTime)}</td>
          <td><strong>${escapeHTML(s.facultyName)}</strong><div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(s.mode)} · ${escapeHTML(s.locationOrLink)}</div></td>
          <td>${statusBadge}${s.studentName ? `<div style="font-size:11.5px;">${escapeHTML(s.studentName)} (${escapeHTML(s.studentUsn)})</div>` : ''}</td>
          <td style="text-align:right;"><div style="display:inline-flex; gap:6px; flex-wrap:wrap;">${bookBtn}${icsBtn}${remindBtn}</div></td>
        </tr>
      `;
    })
    .join('');
}

async function handlePublishPtm(e) {
  e.preventDefault();
  try {
    await apiFetch('/comm/ptm/slots', {
      method: 'POST',
      body: {
        dateString: document.getElementById('ptmDate').value,
        startTime: document.getElementById('ptmStart').value,
        endTime: document.getElementById('ptmEnd').value,
        mode: document.getElementById('ptmMode').value,
        locationOrLink: document.getElementById('ptmLocation').value.trim()
      }
    });
    showToast(t('status.saved'), t('comm.ptm.publishBtn'), 'success');
    await loadPtmSlots();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handlePtmActions(e) {
  const bookBtn = e.target.closest('[data-book-ptm]');
  if (bookBtn) {
    try {
      await apiFetch(`/comm/ptm/slots/${bookBtn.dataset.bookPtm}/book`, {
        method: 'POST',
        body: {}
      });
      showToast(t('status.saved'), t('comm.ptm.statusBooked'), 'success');
      await loadPtmSlots();
    } catch (err) {
      showToast(t('status.error'), err.message, 'error');
    }
    return;
  }

  const icsBtn = e.target.closest('[data-ics-ptm]');
  if (icsBtn) {
    const resp = await fetch(`/api/v1/comm/ptm/slots/${icsBtn.dataset.icsPtm}/ics`, {
      headers: { Authorization: `Bearer ${getToken()}` }
    });
    if (!resp.ok) return;
    const text = await resp.text();
    const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ptm-${icsBtn.dataset.icsDate || 'invite'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }

  const remindBtn = e.target.closest('[data-remind-ptm]');
  if (remindBtn) {
    try {
      await apiFetch(`/comm/ptm/slots/${remindBtn.dataset.remindPtm}/remind`, {
        method: 'POST',
        body: {}
      });
      showToast(t('status.saved'), t('comm.ptm.remindBtn'), 'success');
    } catch (err) {
      showToast(t('status.error'), err.message, 'error');
    }
  }
}

// ---------- 4. Preferences & Real VAPID Web Push ----------

async function loadPreferences() {
  try {
    const res = await apiFetch('/comm/preferences');
    const p = res.data || {};
    if (p.channels) {
      document.getElementById('prefChInApp').checked = p.channels.inApp !== false;
      document.getElementById('prefChWebPush').checked = p.channels.webPush !== false;
      document.getElementById('prefChEmail').checked = p.channels.email !== false;
      document.getElementById('prefChSms').checked = Boolean(p.channels.sms);
      document.getElementById('prefChWhatsapp').checked = Boolean(p.channels.whatsapp);
    }
    if (p.events) {
      document.getElementById('prefEvAnnouncement').checked = p.events.Announcement !== false;
      document.getElementById('prefEvMessage').checked = p.events.Message !== false;
      document.getElementById('prefEvPtm').checked = p.events.PTM !== false;
      document.getElementById('prefEvAbsence').checked = p.events.Absence !== false;
      document.getElementById('prefEvLowAtt').checked = p.events.LowAttendance !== false;
      document.getElementById('prefEvLeave').checked = p.events.Leave !== false;
      document.getElementById('prefEvMarks').checked = p.events.Marks !== false;
    }
    if (p.quietHours) {
      document.getElementById('prefQuietEnabled').checked = Boolean(p.quietHours.enabled);
      document.getElementById('prefQuietStart').value = p.quietHours.startTime || '22:00';
      document.getElementById('prefQuietEnd').value = p.quietHours.endTime || '07:00';
    }
    document.getElementById('prefDigest').value = p.digestFrequency || 'daily';
    document.getElementById('prefLang').value = p.language || 'en';
  } catch (_err) {}
}

async function handleSavePreferences(e) {
  e.preventDefault();
  try {
    const lang = document.getElementById('prefLang').value;
    await apiFetch('/comm/preferences', {
      method: 'PUT',
      body: {
        language: lang,
        digestFrequency: document.getElementById('prefDigest').value,
        quietHours: {
          enabled: document.getElementById('prefQuietEnabled').checked,
          startTime: document.getElementById('prefQuietStart').value,
          endTime: document.getElementById('prefQuietEnd').value
        },
        channels: {
          inApp: document.getElementById('prefChInApp').checked,
          webPush: document.getElementById('prefChWebPush').checked,
          email: document.getElementById('prefChEmail').checked,
          sms: document.getElementById('prefChSms').checked,
          whatsapp: document.getElementById('prefChWhatsapp').checked
        },
        events: {
          Announcement: document.getElementById('prefEvAnnouncement').checked,
          Message: document.getElementById('prefEvMessage').checked,
          PTM: document.getElementById('prefEvPtm').checked,
          Absence: document.getElementById('prefEvAbsence').checked,
          LowAttendance: document.getElementById('prefEvLowAtt').checked,
          Leave: document.getElementById('prefEvLeave').checked,
          Marks: document.getElementById('prefEvMarks').checked
        }
      }
    });
    await window.I18n.setLocale(lang);
    showToast(t('status.saved'), t('comm.pref.saveBtn'), 'success');
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function loadPushSubscriptions() {
  try {
    const res = await apiFetch('/comm/push/subscriptions');
    cachedPushSubs = res.data || [];
    renderPushSubscriptions();
  } catch (_err) {}
}

function renderPushSubscriptions() {
  const listEl = document.getElementById('pushSubscriptionsList');
  if (!listEl) return;
  if (!cachedPushSubs.length) {
    listEl.innerHTML = `<div style="font-size:12.5px; color:var(--text-muted);">${escapeHTML(t('comm.push.empty'))}</div>`;
    return;
  }
  listEl.innerHTML = cachedPushSubs
    .map(
      (s) => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-radius:8px; background:var(--surface-subtle); font-size:12px;">
        <div><strong>${escapeHTML(s.deviceLabel)}</strong><div style="color:var(--text-muted); font-family:monospace; font-size:11px;">${escapeHTML(s.endpoint.slice(0, 48))}...</div></div>
        <button type="button" class="btn btn-danger btn-sm" data-remove-push="${escapeHTML(s._id)}">${escapeHTML(t('comm.push.removeBtn'))}</button>
      </div>`
    )
    .join('');
}

async function handleSubscribePush() {
  const noteEl = document.getElementById('pushStatusNote');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (noteEl) noteEl.textContent = t('comm.push.unsupported');
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      if (noteEl) noteEl.textContent = t('comm.push.unsupported');
      return;
    }
    const keyRes = await apiFetch('/comm/push/vapid-public-key');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey)
    });
    const json = sub.toJSON();
    await apiFetch('/comm/push/subscribe', {
      method: 'POST',
      body: {
        endpoint: json.endpoint,
        keys: json.keys,
        deviceLabel: navigator.platform || 'Web Browser'
      }
    });
    showToast(t('status.saved'), t('comm.push.subscribeBtn'), 'success');
    await loadPushSubscriptions();
  } catch (err) {
    if (noteEl) noteEl.textContent = err.message;
  }
}

async function handleTestPush() {
  try {
    await apiFetch('/comm/push/test', { method: 'POST', body: {} });
    showToast(t('status.saved'), t('comm.push.testBtn'), 'info');
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handlePushListActions(e) {
  const btn = e.target.closest('[data-remove-push]');
  if (!btn) return;
  try {
    await apiFetch(`/comm/push/subscriptions/${btn.dataset.removePush}`, { method: 'DELETE' });
    await loadPushSubscriptions();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}
