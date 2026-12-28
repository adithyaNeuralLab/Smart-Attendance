// Floating Natural-Language AI Assistant Chat Widget (Strict CSP, Auto-Mounted on All Authenticated Portals)

(function () {
  if (window.__aiAssistantMounted) return;
  window.__aiAssistantMounted = true;

  function isLoginPage() {
    const p = window.location.pathname.toLowerCase();
    return (
      p.endsWith('/login.html') ||
      p.endsWith('/student-login.html') ||
      p.endsWith('/teacher-login.html') ||
      p.endsWith('/parent-login.html') ||
      p === '/'
    );
  }

  function safeEscape(str) {
    if (typeof window.escapeHTML === 'function') return window.escapeHTML(str);
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function mountWidget() {
    if (isLoginPage()) return;
    const token = typeof window.getToken === 'function' ? window.getToken() : null;
    const user = typeof window.getUser === 'function' ? window.getUser() : null;
    if (!token || !user) return;
    if (document.getElementById('aiAssistantLauncherBtn')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'aiAssistantRoot';
    wrapper.style.position = 'fixed';
    wrapper.style.right = '22px';
    wrapper.style.bottom = '22px';
    wrapper.style.zIndex = '1050';
    wrapper.style.fontFamily = 'Inter, system-ui, sans-serif';

    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.id = 'aiAssistantLauncherBtn';
    launcher.className = 'btn btn-primary';
    launcher.setAttribute('aria-label', 'Open AI Academic Assistant');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.style.borderRadius = '999px';
    launcher.style.padding = '12px 16px';
    launcher.style.boxShadow = '0 10px 25px rgba(15, 23, 42, 0.25)';
    launcher.innerHTML =
      '<i class="fas fa-robot" aria-hidden="true"></i> <span>AI Assistant</span>';

    const panel = document.createElement('section');
    panel.id = 'aiAssistantPanel';
    panel.setAttribute('aria-label', 'AI Academic Assistant Chat');
    panel.style.display = 'none';
    panel.style.position = 'fixed';
    panel.style.right = '22px';
    panel.style.bottom = '76px';
    panel.style.width = 'min(390px, calc(100vw - 32px))';
    panel.style.maxHeight = 'min(540px, calc(100vh - 110px))';
    panel.style.background = 'var(--surface-card, #ffffff)';
    panel.style.color = 'var(--text-primary, #0f172a)';
    panel.style.border = '1px solid var(--border-color, #e2e8f0)';
    panel.style.borderRadius = '14px';
    panel.style.boxShadow = '0 20px 45px rgba(15, 23, 42, 0.28)';
    panel.style.flexDirection = 'column';
    panel.style.overflow = 'hidden';

    panel.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; padding:12px 14px; background:var(--primary-600, #4f46e5); color:#ffffff;">
        <div style="display:flex; align-items:center; gap:8px;">
          <i class="fas fa-robot" aria-hidden="true"></i>
          <div>
            <div style="font-size:13.5px; font-weight:700;">AI Academic Assistant</div>
            <div id="aiAssistantMeta" style="font-size:11px; opacity:0.88;">RBAC &amp; Campus-Scoped Tool Calling</div>
          </div>
        </div>
        <button type="button" id="aiAssistantCloseBtn" aria-label="Close AI Assistant" style="background:transparent; border:none; color:#ffffff; cursor:pointer; font-size:15px; padding:4px 6px;">
          <i class="fas fa-times" aria-hidden="true"></i>
        </button>
      </div>
      <div id="aiAssistantQuickPrompts" style="display:flex; flex-wrap:wrap; gap:6px; padding:10px 12px; border-bottom:1px solid var(--border-color, #e2e8f0); background:var(--surface-subtle, #f8fafc);"></div>
      <div id="aiAssistantMessages" role="log" aria-live="polite" style="flex:1; overflow-y:auto; padding:12px; display:flex; flex-direction:column; gap:10px; min-height:200px; max-height:300px; font-size:12.5px;"></div>
      <form id="aiAssistantForm" style="display:flex; gap:8px; padding:10px 12px; border-top:1px solid var(--border-color, #e2e8f0); background:var(--surface-subtle, #f8fafc);">
        <input type="text" id="aiAssistantInput" class="form-control" placeholder="Ask about attendance, skips, marks..." maxlength="500" required autocomplete="off" style="font-size:12.5px; padding:8px 10px;">
        <button type="submit" id="aiAssistantSendBtn" class="btn btn-primary btn-sm" aria-label="Send question">
          <i class="fas fa-paper-plane" aria-hidden="true"></i>
        </button>
      </form>
    `;

    wrapper.appendChild(panel);
    wrapper.appendChild(launcher);
    document.body.appendChild(wrapper);

    let capabilitiesLoaded = false;

    function appendMessage(roleType, text, metaPills = []) {
      const log = document.getElementById('aiAssistantMessages');
      if (!log) return;
      const bubble = document.createElement('div');
      const isUser = roleType === 'user';
      bubble.style.alignSelf = isUser ? 'flex-end' : 'flex-start';
      bubble.style.maxWidth = '92%';
      bubble.style.padding = '9px 11px';
      bubble.style.borderRadius = '10px';
      bubble.style.whiteSpace = 'pre-wrap';
      bubble.style.lineHeight = '1.45';
      bubble.style.background = isUser
        ? 'var(--primary-600, #4f46e5)'
        : 'var(--surface-subtle, #f1f5f9)';
      bubble.style.color = isUser ? '#ffffff' : 'var(--text-primary, #0f172a)';

      let pillsHtml = '';
      if (metaPills.length > 0) {
        pillsHtml = `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:6px;">${metaPills
          .map(
            (p) =>
              `<span style="font-size:10px; padding:2px 6px; border-radius:999px; background:rgba(79,70,229,0.12); color:var(--primary-600, #4f46e5); font-weight:600;">${safeEscape(p)}</span>`
          )
          .join('')}</div>`;
      }
      bubble.innerHTML = `<div>${safeEscape(text)}</div>${pillsHtml}`;
      log.appendChild(bubble);
      log.scrollTop = log.scrollHeight;
    }

    async function loadCapabilities() {
      if (capabilitiesLoaded) return;
      capabilitiesLoaded = true;
      appendMessage(
        'assistant',
        `Hi ${user.name || 'there'}! Ask me a question within your ${user.role} permissions. Every answer uses verified RBAC-scoped tools.`
      );
      try {
        const res = await window.apiFetch('/ai/assistant/tools');
        const info = res.data || {};
        const metaEl = document.getElementById('aiAssistantMeta');
        if (metaEl) {
          metaEl.textContent = `Provider: ${info.provider || 'mock'} · Role: ${info.role || user.role} · ${(info.tools || []).length} tools`;
        }
        const quickBox = document.getElementById('aiAssistantQuickPrompts');
        if (quickBox && Array.isArray(info.quickPrompts)) {
          quickBox.innerHTML = info.quickPrompts
            .map(
              (q) =>
                `<button type="button" class="btn btn-secondary btn-sm ai-quick-chip" data-quick-prompt="${safeEscape(q)}" style="font-size:11px; padding:4px 8px;">${safeEscape(q)}</button>`
            )
            .join('');
        }
      } catch (_err) {}
    }

    async function sendPrompt(promptText) {
      const clean = String(promptText || '').trim();
      if (!clean) return;
      const input = document.getElementById('aiAssistantInput');
      const sendBtn = document.getElementById('aiAssistantSendBtn');
      appendMessage('user', clean);
      if (input) input.value = '';
      if (sendBtn) sendBtn.disabled = true;

      try {
        const res = await window.apiFetch('/ai/assistant/chat', {
          method: 'POST',
          body: { message: clean }
        });
        const d = res.data || {};
        const pills = [];
        if (d.provider) pills.push(`provider:${d.provider}`);
        if (Array.isArray(d.toolCalls)) {
          d.toolCalls.forEach((tc) => pills.push(`tool:${tc.tool} (${tc.status})`));
        }
        if (d.piiRedacted) pills.push('PII Redacted');
        if (d.injectionFlagged) pills.push('Guardrail Triggered');
        appendMessage('assistant', d.reply || 'No response generated.', pills);
      } catch (err) {
        appendMessage('assistant', err.message || 'Assistant request failed.', ['blocked']);
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    }

    launcher.addEventListener('click', () => {
      const open = panel.style.display === 'flex';
      panel.style.display = open ? 'none' : 'flex';
      launcher.setAttribute('aria-expanded', open ? 'false' : 'true');
      if (!open) {
        loadCapabilities();
        document.getElementById('aiAssistantInput')?.focus();
      }
    });

    document.getElementById('aiAssistantCloseBtn')?.addEventListener('click', () => {
      panel.style.display = 'none';
      launcher.setAttribute('aria-expanded', 'false');
    });

    document.getElementById('aiAssistantQuickPrompts')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-quick-prompt]');
      if (!chip) return;
      sendPrompt(chip.dataset.quickPrompt);
    });

    document.getElementById('aiAssistantForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      sendPrompt(document.getElementById('aiAssistantInput')?.value || '');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountWidget);
  } else {
    mountWidget();
  }
})();
