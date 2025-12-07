/**
 * Review Queue Page JavaScript
 * Handles interactions for the source review queue management page
 */

// ============================================
// Actions Menu
// ============================================

function toggleActionsMenu(button) {
  const menu = button.nextElementSibling;
  const wasOpen = menu.classList.contains('show');

  // Close all other menus first
  document.querySelectorAll('.actions-menu.show').forEach(m => {
    m.classList.remove('show');
  });

  // Toggle this one
  if (!wasOpen) {
    menu.classList.add('show');

    // Close on click outside
    setTimeout(() => {
      document.addEventListener('click', closeActionsOnOutside);
    }, 0);
  }
}

function closeActionsOnOutside(e) {
  if (!e.target.closest('.actions-wrapper')) {
    document.querySelectorAll('.actions-menu.show').forEach(m => {
      m.classList.remove('show');
    });
    document.removeEventListener('click', closeActionsOnOutside);
  }
}

// ============================================
// Source Actions
// ============================================

async function huntSource(sourceId) {
  try {
    const response = await fetch(`/queue/${sourceId}/hunt`, { method: 'POST' });
    const result = await response.json();

    if (result.success) {
      alert('Hunt started! Refresh to see progress.');
      location.reload();
    } else {
      alert('Hunt failed: ' + result.error);
    }
  } catch (error) {
    alert('Hunt error: ' + error.message);
  }
}

async function promoteSource(sourceId) {
  if (!confirm('Promote this source to production?')) return;

  try {
    const response = await fetch(`/queue/${sourceId}/promote`, { method: 'POST' });
    const result = await response.json();

    if (result.success) {
      alert('Source promoted!');
      location.reload();
    } else {
      alert('Promote failed: ' + result.error);
    }
  } catch (error) {
    alert('Promote error: ' + error.message);
  }
}

async function rejectSource(sourceId) {
  const reason = prompt('Rejection reason (optional):');
  if (reason === null) return; // User cancelled

  try {
    const response = await fetch(`/queue/${sourceId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason })
    });
    const result = await response.json();

    if (result.success) {
      location.reload();
    } else {
      alert('Reject failed: ' + result.error);
    }
  } catch (error) {
    alert('Reject error: ' + error.message);
  }
}

function viewDetails(sourceId) {
  // TODO: Implement details modal or navigate to details page
  window.location.href = `/queue/${sourceId}`;
}

async function deleteSource(sourceId) {
  if (!confirm('Delete this source?')) return;

  try {
    const response = await fetch(`/queue/${sourceId}`, { method: 'DELETE' });
    const result = await response.json();

    if (result.success) {
      const row = document.querySelector(`tr[data-task-id="${sourceId}"]`);
      if (row) {
        row.remove();
      }
      location.reload();
    } else {
      alert('Delete failed: ' + result.error);
    }
  } catch (error) {
    alert('Delete error: ' + error.message);
  }
}

// ============================================
// Quick Add Form
// ============================================

document.getElementById('quick-add-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();

  const formData = new FormData(e.target);
  const domain = formData.get('domain').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const displayName = formData.get('display_name') || generateDisplayName(domain);

  const data = {
    domain,
    display_name: displayName,
    status: 'new'
  };

  try {
    const response = await fetch('/queue/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });

    const result = await response.json();

    if (result.success) {
      location.reload();
    } else {
      alert('Add failed: ' + result.error);
    }
  } catch (error) {
    alert('Add error: ' + error.message);
  }
});

function generateDisplayName(domain) {
  try {
    return domain
      .replace(/^www\./, '')
      .replace(/\.(gov|org|com|net|edu|us)$/, '')
      .replace(/\./g, ' ')
      .split(/[-_\s]/)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  } catch {
    return domain;
  }
}

// ============================================
// Import Modal
// ============================================

function showImportModal() {
  document.getElementById('import-modal').style.display = 'flex';
}

function hideImportModal() {
  document.getElementById('import-modal').style.display = 'none';
}

async function importDomains() {
  const textarea = document.getElementById('import-textarea');
  const text = textarea.value.trim();

  if (!text) {
    alert('Please enter domains to import');
    return;
  }

  let domains;
  try {
    // Try parsing as JSON first
    domains = JSON.parse(text);
  } catch {
    // Parse as line-separated domains
    domains = text.split('\n')
      .map(line => line.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
      .filter(line => line && line.includes('.'))
      .map(domain => ({
        domain,
        display_name: generateDisplayName(domain)
      }));
  }

  if (!Array.isArray(domains) || domains.length === 0) {
    alert('No valid domains found');
    return;
  }

  try {
    const response = await fetch('/queue/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domains })
    });

    const result = await response.json();

    if (result.success) {
      alert(`Imported ${result.count} domains`);
      location.reload();
    } else {
      alert('Import failed: ' + result.error);
    }
  } catch (error) {
    alert('Import error: ' + error.message);
  }
}

// Close modal on escape key
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hideImportModal();
  }
});

// Close modal on backdrop click
document.getElementById('import-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'import-modal') {
    hideImportModal();
  }
});
