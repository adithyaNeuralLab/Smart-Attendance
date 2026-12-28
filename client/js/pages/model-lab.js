// Admin AI Model Lab — Logistic Regression Trainer, Rule-Based Benchmark & PII Policy

let comparisonChartInstance = null;
let weightsChartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin']);
  if (!user) return;
  populateUserProfile(user);

  document.getElementById('trainModelForm')?.addEventListener('submit', handleTrainModel);
  document.getElementById('aiPolicyForm')?.addEventListener('submit', handleSavePolicy);

  document.getElementById('modelVersionsBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-activate-id]');
    if (!btn) return;
    try {
      const res = await apiFetch(`/ai/model-lab/models/${btn.dataset.activateId}/activate`, {
        method: 'POST',
        body: {}
      });
      showToast('Activated', res.message || 'Model version activated.', 'success');
      await loadModelLab();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  await loadModelLab();
});

async function loadModelLab() {
  try {
    const res = await apiFetch('/ai/model-lab/models');
    const d = res.data || {};
    const active = d.activeModel;

    document.getElementById('labLlmProvider').textContent = d.provider || 'mock';
    document.getElementById('labArchiveCount').textContent = d.archiveCount ?? 0;
    document.getElementById('labArchiveSamples').textContent = d.archivedSampleCount ?? 0;

    if (d.policy) {
      document.getElementById('policyAssistantEnabled').checked =
        d.policy.assistantEnabled !== false;
      document.getElementById('policyAllowExternalPii').checked = Boolean(
        d.policy.allowExternalPii
      );
    }

    if (active) {
      const m = active.metrics || {};
      const r = active.ruleBasedComparison || {};
      document.getElementById('labActiveVersion').textContent = active.version;
      document.getElementById('labActiveAuc').textContent = Number(m.auc || 0).toFixed(3);
      document.getElementById('labRuleAuc').textContent = Number(r.auc || 0).toFixed(3);
      document.getElementById('labPrecRecall').textContent =
        `${Math.round((m.precision || 0) * 100)}% / ${Math.round((m.recall || 0) * 100)}%`;
      document.getElementById('labF1').textContent = Number(m.f1 || 0).toFixed(3);

      renderComparisonChart(m, r);
      renderWeightsChart(active.featureImportance || []);
    } else {
      document.getElementById('labActiveVersion').textContent = 'None';
    }

    renderModelVersionsTable(d.models || []);
  } catch (err) {
    showToast('Model Lab Error', err.message, 'error');
  }
}

function renderComparisonChart(mlMetrics, ruleMetrics) {
  const canvas = document.getElementById('modelComparisonChart');
  if (!canvas || typeof window.Chart !== 'function') return;
  if (comparisonChartInstance) comparisonChartInstance.destroy();

  comparisonChartInstance = new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: ['Accuracy', 'Precision', 'Recall', 'F1 Score', 'AUC-ROC'],
      datasets: [
        {
          label: 'Logistic Regression',
          data: [
            mlMetrics.accuracy || 0,
            mlMetrics.precision || 0,
            mlMetrics.recall || 0,
            mlMetrics.f1 || 0,
            mlMetrics.auc || 0
          ],
          backgroundColor: '#4f46e5',
          borderRadius: 6
        },
        {
          label: 'Rule-Based Engine',
          data: [
            ruleMetrics.accuracy || 0,
            ruleMetrics.precision || 0,
            ruleMetrics.recall || 0,
            ruleMetrics.f1 || 0,
            ruleMetrics.auc || 0
          ],
          backgroundColor: '#10b981',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { min: 0, max: 1 } }
    }
  });
}

function renderWeightsChart(featureImportance) {
  const canvas = document.getElementById('featureWeightsChart');
  if (!canvas || typeof window.Chart !== 'function') return;
  if (weightsChartInstance) weightsChartInstance.destroy();

  weightsChartInstance = new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: featureImportance.map((f) => f.feature),
      datasets: [
        {
          label: 'Standardized Weight (+ raises defaulter risk)',
          data: featureImportance.map((f) => f.weight),
          backgroundColor: featureImportance.map((f) =>
            f.weight >= 0 ? 'rgba(239, 68, 68, 0.78)' : 'rgba(16, 185, 129, 0.78)'
          ),
          borderRadius: 6
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false
    }
  });
}

function renderModelVersionsTable(models) {
  const tbody = document.getElementById('modelVersionsBody');
  if (!tbody) return;
  if (!models.length) {
    tbody.innerHTML =
      '<tr><td colspan="7" style="text-align:center; padding:20px; color:var(--text-muted);">No trained models yet. Click Train New Version above.</td></tr>';
    return;
  }
  tbody.innerHTML = models
    .map((m) => {
      const mm = m.metrics || {};
      const rm = m.ruleBasedComparison || {};
      const statusBadge = m.isActive
        ? '<span class="badge badge-success">Active</span>'
        : '<span class="badge badge-neutral">Archived</span>';
      const actionHtml = m.isActive
        ? '<span style="font-size:12px; color:var(--text-muted);">In Use</span>'
        : `<button type="button" class="btn btn-secondary btn-sm" data-activate-id="${escapeHTML(m._id)}">Activate</button>`;
      return `
        <tr>
          <td><strong>${escapeHTML(m.version)}</strong><div style="font-size:11px; color:var(--text-muted);">${escapeHTML(m.notes || '')}</div></td>
          <td>${formatDate(m.createdAt)}</td>
          <td style="text-align:center;">${Number(m.trainingSampleCount)} / ${Number(m.validationSampleCount)}</td>
          <td style="text-align:center;">${Number(mm.precision || 0).toFixed(2)} / ${Number(mm.recall || 0).toFixed(2)} / <strong>${Number(mm.f1 || 0).toFixed(2)}</strong></td>
          <td style="text-align:center;"><strong>${Number(mm.auc || 0).toFixed(3)}</strong> vs ${Number(rm.auc || 0).toFixed(3)}</td>
          <td>${statusBadge}</td>
          <td style="text-align:right;">${actionHtml}</td>
        </tr>
      `;
    })
    .join('');
}

async function handleTrainModel(e) {
  e.preventDefault();
  const btn = document.getElementById('trainSubmitBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch('/ai/model-lab/train', {
      method: 'POST',
      body: {
        learningRate: Number(document.getElementById('trainLr').value),
        epochs: Number(document.getElementById('trainEpochs').value),
        l2Lambda: Number(document.getElementById('trainL2').value),
        notes: document.getElementById('trainNotes').value.trim(),
        activate: document.getElementById('trainAutoActivate').checked
      }
    });
    showToast('Model Trained', res.message || 'New model trained successfully.', 'success');
    document.getElementById('trainNotes').value = '';
    await loadModelLab();
  } catch (err) {
    showToast('Training Failed', err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleSavePolicy(e) {
  e.preventDefault();
  try {
    await apiFetch('/ai/policy', {
      method: 'PUT',
      body: {
        assistantEnabled: document.getElementById('policyAssistantEnabled').checked,
        allowExternalPii: document.getElementById('policyAllowExternalPii').checked
      }
    });
    showToast('Policy Saved', 'Campus AI & PII governance policy updated.', 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}
