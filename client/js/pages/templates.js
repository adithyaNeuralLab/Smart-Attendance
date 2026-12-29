// Admin Notification Template Manager (Email / SMS / WhatsApp + India TRAI DLT + EN/HI/KN)

let cachedTemplates = [];

function t(key, vars) {
  return window.I18n ? window.I18n.t(key, vars) : key;
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin']);
  if (!user) return;
  populateUserProfile(user);
  await window.I18n.init();

  document.getElementById('templateForm')?.addEventListener('submit', handleSaveTemplate);
  document.getElementById('renderPreviewBtn')?.addEventListener('click', handlePreviewTemplate);
  document.getElementById('templatesTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-tpl]');
    if (!btn) return;
    const found = cachedTemplates.find((x) => String(x._id) === btn.dataset.editTpl);
    if (found) loadTemplateIntoEditor(found);
  });

  window.addEventListener('i18n:changed', renderTemplatesTable);
  await loadTemplates();
});

async function loadTemplates() {
  try {
    const res = await apiFetch('/comm/templates');
    cachedTemplates = res.data || [];
    renderTemplatesTable();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

function renderTemplatesTable() {
  const tbody = document.getElementById('templatesTableBody');
  if (!tbody) return;
  if (!cachedTemplates.length) {
    tbody.innerHTML = `<tr><td style="text-align:center; padding:24px; color:var(--text-muted);">${escapeHTML(t('tpl.empty'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = cachedTemplates
    .map((tpl) => {
      const dltBadge =
        tpl.channel === 'sms'
          ? tpl.dltTemplateId
            ? `<span class="badge badge-success">${escapeHTML(t('tpl.dltOk'))}: ${escapeHTML(tpl.dltTemplateId)}</span>`
            : `<span class="badge badge-danger">${escapeHTML(t('tpl.dltMissing'))}</span>`
          : '<span class="badge badge-neutral">N/A</span>';
      return `
        <tr>
          <td><strong style="font-family:monospace;">${escapeHTML(tpl.key)}</strong><div style="font-size:12px; color:var(--text-muted);">${escapeHTML(tpl.name)}</div></td>
          <td><span class="badge badge-info">${escapeHTML(tpl.channel.toUpperCase())}</span></td>
          <td>${dltBadge}</td>
          <td style="font-size:12px;">${escapeHTML((tpl.variables || []).join(', '))}</td>
          <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-edit-tpl="${escapeHTML(tpl._id)}">${escapeHTML(t('tpl.editBtn'))}</button></td>
        </tr>
      `;
    })
    .join('');
}

function loadTemplateIntoEditor(tpl) {
  document.getElementById('tplKey').value = tpl.key || '';
  document.getElementById('tplName').value = tpl.name || '';
  document.getElementById('tplChannel').value = tpl.channel || 'email';
  document.getElementById('tplDltId').value = tpl.dltTemplateId || '';
  document.getElementById('tplDltEntity').value = tpl.dltEntityId || '';
  document.getElementById('tplSenderId').value = tpl.senderId || 'SMATTN';
  document.getElementById('tplVars').value = (tpl.variables || []).join(', ');
  document.getElementById('tplEnSubj').value = tpl.translations?.en?.subject || '';
  document.getElementById('tplEnBody').value = tpl.translations?.en?.body || '';
  document.getElementById('tplHiSubj').value = tpl.translations?.hi?.subject || '';
  document.getElementById('tplHiBody').value = tpl.translations?.hi?.body || '';
  document.getElementById('tplKnSubj').value = tpl.translations?.kn?.subject || '';
  document.getElementById('tplKnBody').value = tpl.translations?.kn?.body || '';
}

function collectEditorTemplate() {
  return {
    key: document.getElementById('tplKey').value.trim(),
    name: document.getElementById('tplName').value.trim(),
    channel: document.getElementById('tplChannel').value,
    dltTemplateId: document.getElementById('tplDltId').value.trim(),
    dltEntityId: document.getElementById('tplDltEntity').value.trim(),
    senderId: document.getElementById('tplSenderId').value.trim(),
    variables: document.getElementById('tplVars').value.trim(),
    translations: {
      en: {
        subject: document.getElementById('tplEnSubj').value.trim(),
        body: document.getElementById('tplEnBody').value.trim()
      },
      hi: {
        subject: document.getElementById('tplHiSubj').value.trim(),
        body: document.getElementById('tplHiBody').value.trim()
      },
      kn: {
        subject: document.getElementById('tplKnSubj').value.trim(),
        body: document.getElementById('tplKnBody').value.trim()
      }
    }
  };
}

async function handleSaveTemplate(e) {
  e.preventDefault();
  try {
    await apiFetch('/comm/templates', {
      method: 'POST',
      body: collectEditorTemplate()
    });
    showToast(t('status.saved'), t('tpl.saveBtn'), 'success');
    await loadTemplates();
  } catch (err) {
    showToast(t('status.error'), err.message, 'error');
  }
}

async function handlePreviewTemplate() {
  const box = document.getElementById('templatePreviewBox');
  try {
    const vars = JSON.parse(document.getElementById('previewVarsJson').value || '{}');
    const res = await apiFetch('/comm/templates/preview', {
      method: 'POST',
      body: {
        template: collectEditorTemplate(),
        locale: document.getElementById('previewLocale').value,
        variables: vars
      }
    });
    const out = res.data || {};
    box.innerHTML = `<div><strong>[${escapeHTML((out.channel || '').toUpperCase())} · ${escapeHTML(out.locale || 'en')}${out.dltTemplateId ? ` · DLT:${escapeHTML(out.dltTemplateId)}` : ''}]</strong></div>${out.subject ? `<div style="margin-top:6px;"><strong>${escapeHTML(out.subject)}</strong></div>` : ''}<div style="margin-top:6px;">${escapeHTML(out.body || '')}</div>`;
  } catch (err) {
    box.textContent = err.message;
  }
}
